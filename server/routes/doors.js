/**
 * Texts, calls, Messenger, Instagram, WhatsApp and forwarded mail for client shops:
 * /api/channels/doors. Each route checks the provider's own signature or key before it
 * reads anything else, and answers 404 while its kind is switched off (lib/ops-doors.js).
 */
import express from "express";
import { asyncHandler } from "../lib/async-handler.js";
import { callIn, mailIn, mailRefusal, metaHello, metaIn, textIn } from "../lib/ops-doors-in.js";
import { ensureOpsSchema } from "../lib/ops-provisioning.js";

export default function createDoorsRouter({ getDb, deps }) {
  const router = express.Router();
  const answer = (handle) => asyncHandler(async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ ok: false, error: "not_ready" });
    ensureOpsSchema(db);
    const out = await handle(db, req);
    res.status(out.status).type(out.type || "application/json").send(typeof out.body === "string" ? out.body : JSON.stringify(out.body));
    // The provider has its answer. The customer's follows when it's ready.
    return Promise.resolve(out.work).catch(() => {});
  });
  // AUTH: webhook-signature (Twilio)
  router.post("/sms/text", answer((db, req) => textIn(db, req, deps)));
  // AUTH: webhook-signature (Twilio)
  router.post("/sms/call", answer((db, req) => callIn(db, req, deps)));
  router.get("/meta", answer((_db, req) => metaHello(req.query)));
  // AUTH: webhook-signature (Meta)
  router.post("/meta", answer((db, req) => metaIn(db, req, deps)));
  // AUTH: webhook-secret (a key in the path, since this sender doesn't sign)
  router.post("/mail/:key", (req, res, next) => {
    const no = mailRefusal(req.params.key);
    return no ? res.status(no.status).json(no.body) : next(); // before up to 12 MB is read
  }, express.raw({ type: "multipart/form-data", limit: "12mb" }), answer(async (db, req) => {
    let fields = {};
    if (Buffer.isBuffer(req.body)) {
      try { for (const [k, v] of await new Response(req.body, { headers: { "content-type": req.get("content-type") } }).formData()) if (typeof v === "string") fields[k] = v.slice(0, 200_000); } catch { /* unreadable: nothing in it */ }
    } else if (req.body && typeof req.body === "object") fields = Object.fromEntries(Object.entries(req.body).filter(([, v]) => typeof v === "string"));
    return mailIn(db, req.params.key, fields, deps);
  }));
  return router;
}
