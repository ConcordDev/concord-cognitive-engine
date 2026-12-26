// server/routes/shared-computers.js
//
// Machine-facing surface for shared computers (wild sweep F7, draft
// only). A person's own spare computer pairs with a one-time code,
// then claims and reports named checked jobs with its own key.
// Flag off (the default) every route here is 404 — the surface does
// not exist, whatever the body looks like (the flag gate runs
// before body parsing, pass 2). This is separate from the internal
// pod-jobs router, which stays loopback + shared-token and is never
// widened.
//
// Auth is the per-machine key only (hash lookup server-side, checked
// on every call, so removing a machine stops its next call at
// once). No person session, no shared token, no self-asserted
// worker id: identity comes from the key row. Every error answer
// is generic JSON — no stack, no paths, no HTML (pass 2).

import express from "express";
import {
  sharedComputersEnabled, pairComplete, machineAuth,
  machineClaim, machineComplete, machineHeartbeat,
} from "../lib/shared-computers.js";

export function createSharedComputersRouter({ getDb } = {}) {
  const router = express.Router();
  const db = (req) => (getDb ? getDb() : req.db || req.app?.locals?.db);

  // Flag gate first: off means 404 before any body parsing, so a
  // malformed or oversized body cannot fingerprint the surface.
  router.use((req, res, next) => {
    if (!sharedComputersEnabled()) return res.sendStatus(404);
    return next();
  });
  router.use(express.json({ limit: "512kb" }));
  router.use((req, res, next) => {
    if (!db(req)) return res.status(503).json({ ok: false, error: "no_database" });
    return next();
  });

  router.post("/pair", (req, res) => {
    const r = pairComplete(db(req), {
      code: req.body?.code,
      source: req.ip || req.socket?.remoteAddress || "unknown",
    });
    return res.status(r.ok ? 200 : 401).json(r);
  });

  const authed = (req, res, next) => {
    const header = req.headers.authorization || "";
    const key = header.startsWith("Bearer ") ? header.slice(7) : "";
    const machine = machineAuth(db(req), key);
    if (!machine) return res.status(401).json({ ok: false, error: "machine_key_refused" });
    req.sharedMachine = machine;
    return next();
  };

  router.post("/heartbeat", authed, (req, res) =>
    res.json(machineHeartbeat(db(req), req.sharedMachine)));
  router.post("/claim", authed, (req, res) =>
    res.json(machineClaim(db(req), req.sharedMachine)));
  router.post("/complete", authed, (req, res) => {
    const r = machineComplete(db(req), req.sharedMachine, {
      jobId: req.body?.jobId, result: req.body?.result });
    return res.status(r.ok ? 200 : 400).json(r);
  });

  router.use((req, res) => res.status(404).json({ ok: false, error: "not_found" }));

  // Generic JSON errors only: malformed JSON 400, oversized 413,
  // anything else 500 — never an Express HTML stack page.
  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err?.type === "entity.too.large" || err?.status === 413 ? 413
      : err?.type === "entity.parse.failed" || err instanceof SyntaxError ? 400
      : 500;
    const error = status === 413 ? "body_too_large"
      : status === 400 ? "bad_json" : "shared_computers_unavailable";
    return res.status(status).json({ ok: false, error });
  });

  return router;
}
