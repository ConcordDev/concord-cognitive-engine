/**
 * The chat box on client websites: /api/channels/web.
 *
 * Any website may load the script, concord-frontend/public/embed/chat.js, and a page's requests
 * are answered only when its shop lists that site (lib/ops-web-chat.js). No cookie or session
 * is read or set here: the page sends a secret it made itself in the body, so there is nothing
 * for another site to forge.
 */
import express from "express";
import { ipKeyGenerator } from "express-rate-limit";
import { asyncHandler } from "../lib/async-handler.js";
import { WEB_CHAT_ACTIONS, webChat } from "../lib/ops-web-chat.js";

export default function createWebChatRouter({ getDb, deps }) {
  const router = express.Router();

  // Limits count one home line as one address: with IPv6 that is a /64, not each of its addresses.
  // Sent as plain text, which a browser may send across sites without asking first.
  const body = express.text({ type: "text/plain", limit: "3600kb" });
  // AUTH: public — a visitor's own secret, in the body, is the only thing that reaches their chat.
  router.post("/:slug/:action", body, asyncHandler(async (req, res) => {
    const { slug, action } = req.params;
    let said = null;
    try { said = JSON.parse(req.body); } catch { /* refused below */ }
    const origin = req.get("origin") || "";
    const out = !WEB_CHAT_ACTIONS.includes(action) ? { status: 404, body: { ok: false, error: "not_found" } }
      : !said || typeof said !== "object" ? { status: 400, body: { ok: false, error: "body_required" } }
        : await webChat(getDb(), { slug, action, origin, address: ipKeyGenerator(req.ip || "", 64), said }, deps);
    // A page that may not show this chat can't read the answer either.
    if (origin && !["chat_unavailable", "not_found"].includes(out.body.error)) res.set({ "Access-Control-Allow-Origin": origin, Vary: "Origin" });
    res.set("Cache-Control", "no-store");
    res.status(out.status).json(out.body);
  }));

  // A body that is too large or malformed.
  router.use((err, _req, res, next) => (err?.type ? res.status(err.status || 400).json({ ok: false, error: err.type === "entity.too.large" ? "photo_too_large" : "body_required" }) : next(err)));
  return router;
}
