/**
 * A client's private page: /api/client-page/:token.
 *
 * AUTH: public, by design. The link's secret is the only thing that reaches the page and it
 * opens one business only (lib/ops-client-page.js). Exact shapes are let through in
 * middleware/csrf.js; nothing here reads a cookie or a session.
 */
import express from "express";
import { asyncHandler } from "../lib/async-handler.js";
import { ensureOpsSchema } from "../lib/ops-provisioning.js";
import { askForCall, noteOpened, signClientAgreement, viewClientPage, writeFromClient } from "../lib/ops-client-page.js";

export default function createClientPageRouter({ getDb, limit }) {
  const router = express.Router();
  const run = (act, writes = true) => asyncHandler(async (req, res) => {
    const db = getDb();
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    if (!db) return res.status(503).json({ ok: false, error: "unavailable" });
    if (writes) ensureOpsSchema(db); // looking can be served by a read-only copy
    const out = act(db, req);
    return res.status(out.status).json(out.body);
  });
  router.get("/:token", run((db, req) => viewClientPage(db, req.params.token), false));
  // AUTH: token (the private link; each call looks up its hash and reaches one business only)
  router.post("/:token/opened", limit, run((db, req) => noteOpened(db, req.params.token)));
  // AUTH: token (the private link; each call looks up its hash and reaches one business only)
  router.post("/:token/sign", limit, run((db, req) => signClientAgreement(db, req.params.token, req.body || {}, { ip: req.ip, agent: req.get("user-agent") })));
  // AUTH: token (the private link; each call looks up its hash and reaches one business only)
  router.post("/:token/message", limit, run((db, req) => writeFromClient(db, req.params.token, req.body || {})));
  // AUTH: token (the private link; each call looks up its hash and reaches one business only)
  router.post("/:token/call", limit, run((db, req) => askForCall(db, req.params.token, req.body || {})));
  return router;
}
