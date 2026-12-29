/**
 * Concord Agents routes.
 *
 * Public:
 *   GET  /a/:slug                          302 to the shared agent
 *   GET  /api/concord-agents/public/:slug  name + link + button snippet
 *   GET  /api/concord-agents/public/:slug/qr.svg | qr.png
 * Gateway (shared-secret header, constant-time compared):
 *   POST /api/concord-agents/gateway/message
 *   POST /api/concord-agents/gateway/reply
 *   POST /api/concord-agents/gateway/escalation
 * Ops (authenticated admin):
 *   POST /api/concord-agents/businesses
 *   POST /api/concord-agents/businesses/:id/pairing-code
 *   POST /api/concord-agents/businesses/:id/revoke-owner
 *   POST /api/concord-agents/businesses/:id/mcp-credential
 *
 * Tenant identity is stamped by the gateway from the channel binding.
 * No route accepts a tenant id from a customer message payload.
 */

import { Router } from "express";
import crypto from "node:crypto";
import {
  buttonSnippet, channelLink, createBusiness, getBusiness, getBusinessBySlug,
  handleGatewayMessage, issueMcpCredential, issuePairingCode, publicLink,
  recordEscalation, recordMessage, revokeOwner, markEscalationDelivered,
  publicProfileOf, verifyChannelBinding, verifyMcpCredential,
  revokeMcpCredential, revokePairingCodes,
} from "../lib/concord-agents.js";

function gatewayAuthed(req) {
  const expected = process.env.CONCORD_AGENT_GATEWAY_SECRET || "";
  const given = String(req.headers["x-concord-agent-gateway"] || "");
  if (!expected || !given) return false;
  const a = crypto.createHash("sha256").update(expected).digest();
  const b = crypto.createHash("sha256").update(given).digest();
  return crypto.timingSafeEqual(a, b);
}

const _gatewayHits = new Map();
function gatewayRateLimited(req) {
  const now = Date.now();
  const key = req.ip || "unknown";
  const entry = _gatewayHits.get(key);
  if (!entry || now - entry.start > 60000) {
    _gatewayHits.set(key, { start: now, count: 1 });
    if (_gatewayHits.size > 10000) _gatewayHits.clear();
    return false;
  }
  entry.count += 1;
  return entry.count > 600;
}

export default function createConcordAgentsRouter({ db, requireRole } = {}) {
  const router = Router();
  router.use(["/api/concord-agents/gateway", "/api/concord-agents/mcp"],
    (req, res, next) => gatewayRateLimited(req)
      ? res.status(429).json({ ok: false, error: "rate_limited" }) : next());
  const admin = requireRole ? requireRole("admin", "owner") : (req, res, next) => next();

  router.get("/a/:slug", (req, res) => {
    const business = db && getBusinessBySlug(db, req.params.slug);
    const target = business && business.status !== "disabled"
      ? channelLink(business) : null;
    if (!target) {
      return res.status(404).type("text/plain")
        .send("Sorry, this link isn't active.");
    }
    return res.redirect(302, target);
  });

  router.get("/api/concord-agents/public/:slug", (req, res) => {
    const business = db && getBusinessBySlug(db, req.params.slug);
    if (!business || business.status === "disabled") {
      return res.status(404).json({ ok: false, error: "link_not_active" });
    }
    res.json({
      ok: true,
      name: business.displayName,
      slug: business.slug,
      link: publicLink(business),
      button: buttonSnippet(business),
      qrSvg: `/api/concord-agents/public/${business.slug}/qr.svg`,
      qrPng: `/api/concord-agents/public/${business.slug}/qr.png`,
    });
  });

  const qr = (format) => async (req, res) => {
    const business = db && getBusinessBySlug(db, req.params.slug);
    if (!business || business.status === "disabled") {
      return res.status(404).json({ ok: false, error: "link_not_active" });
    }
    try {
      const QRCode = (await import("qrcode")).default;
      const url = publicLink(business);
      if (format === "svg") {
        const svg = await QRCode.toString(url, { type: "svg", margin: 1 });
        return res.type("image/svg+xml").send(svg);
      }
      const png = await QRCode.toBuffer(url, { type: "png", margin: 1, width: 512 });
      return res.type("image/png").send(png);
    } catch {
      return res.status(503).json({ ok: false, error: "qr_unavailable" });
    }
  };
  router.get("/api/concord-agents/public/:slug/qr.svg", qr("svg"));
  router.get("/api/concord-agents/public/:slug/qr.png", qr("png"));

  // AUTH: webhook-signature
  router.post("/api/concord-agents/gateway/message", (req, res) => {
    if (!gatewayAuthed(req)) return res.status(401).json({ ok: false });
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    const { channel, channelUserId, text, startBusinessId, brandedBusinessId } = req.body || {};
    if (!["telegram", "sms"].includes(channel) || !channelUserId) {
      return res.status(400).json({ ok: false, error: "bad_request" });
    }
    if (channel === "sms") {
      if (process.env.CONCORD_AGENT_SMS_ENABLED !== "1") {
        return res.status(503).json({ ok: false, error: "sms_not_enabled" });
      }
      let target = getBusiness(db, brandedBusinessId);
      if (!target && /^CNC-/i.test(String(text || "").trim())) {
        // Pairing destination wins over any existing chat binding.
        const cryptoHash = crypto.createHash("sha256")
          .update(String(text).trim().toUpperCase()).digest("hex");
        const codeRow = db.prepare(
          "SELECT business_id FROM agent_pairing_codes WHERE code_hash = ?").get(cryptoHash);
        if (codeRow) target = getBusiness(db, codeRow.business_id);
      }
      if (!target) target = getBusiness(db, startBusinessId);
      if (!target) {
        const bound = db.prepare(`SELECT business_id FROM agent_chat_bindings
          WHERE channel = ? AND channel_user_id = ?`)
          .get(channel, String(channelUserId));
        if (bound) target = getBusiness(db, bound.business_id);
      }
      if (!target?.smsEnabled) {
        return res.status(503).json({ ok: false, error: "sms_not_enabled_for_business" });
      }
    }
    // NOTE: req.body.businessId / tenant fields are deliberately not
    // read. Tenant comes from startBusinessId (channel /start payload
    // stamped by the gateway) or the existing chat binding only.
    const result = handleGatewayMessage(db, {
      channel, channelUserId: String(channelUserId),
      text: String(text || ""), startBusinessId: startBusinessId || null,
      brandedBusinessId: brandedBusinessId || null,
    });
    if (result.business) {
      result.business = { ...result.business, profile: publicProfileOf(result.business) };
    }
    res.json({ ok: true, ...result });
  });

  // AUTH: webhook-signature
  router.post("/api/concord-agents/gateway/reply", (req, res) => {
    if (!gatewayAuthed(req)) return res.status(401).json({ ok: false });
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    const { channel, channelUserId, businessId, text } = req.body || {};
    // The gateway stamps businessId from its own binding; verify the
    // business exists so a stray id cannot write orphan history.
    if (!getBusiness(db, businessId) ||
        !verifyChannelBinding(db, channel, channelUserId, businessId)) {
      return res.status(403).json({ ok: false, error: "binding_mismatch" });
    }
    recordMessage(db, channel, String(channelUserId), businessId, "agent",
      String(text || ""));
    res.json({ ok: true });
  });

  // AUTH: webhook-signature
  router.post("/api/concord-agents/gateway/escalation", (req, res) => {
    if (!gatewayAuthed(req)) return res.status(401).json({ ok: false });
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    const { channel, channelUserId, businessId, message, deliveredId } = req.body || {};
    if (deliveredId) {
      const esc = db.prepare("SELECT business_id FROM agent_escalations WHERE id = ?")
        .get(String(deliveredId));
      if (!esc || esc.business_id !== businessId ||
          !verifyChannelBinding(db, channel, channelUserId, businessId)) {
        return res.status(403).json({ ok: false, error: "binding_mismatch" });
      }
      markEscalationDelivered(db, String(deliveredId));
      return res.json({ ok: true });
    }
    if (!getBusiness(db, businessId) ||
        !verifyChannelBinding(db, channel, channelUserId, businessId)) {
      return res.status(403).json({ ok: false, error: "binding_mismatch" });
    }
    const id = recordEscalation(db, businessId, channel,
      String(channelUserId), String(message || ""));
    res.json({ ok: true, id, persisted: true });
  });

  // AUTH: admin role middleware
  router.post("/api/concord-agents/businesses", admin, (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    try {
      const business = createBusiness(db, req.body || {});
      res.status(201).json({ ok: true, business, link: publicLink(business),
        button: buttonSnippet(business) });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // AUTH: admin role middleware
  router.post("/api/concord-agents/businesses/:id/pairing-code", admin, (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    try {
      res.json({ ok: true, ...issuePairingCode(db, req.params.id) });
    } catch (err) {
      res.status(404).json({ ok: false, error: err.message });
    }
  });

  // AUTH: admin role middleware
  router.post("/api/concord-agents/businesses/:id/revoke-owner", admin, (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    const { channel = "telegram", channelUserId } = req.body || {};
    const changes = revokeOwner(db, req.params.id, channel, String(channelUserId || ""));
    res.json({ ok: true, revoked: changes });
  });

  // AUTH: admin role middleware
  router.post("/api/concord-agents/businesses/:id/mcp-credential", admin, (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    try {
      res.status(201).json({ ok: true, ...issueMcpCredential(db, req.params.id) });
    } catch (err) {
      res.status(404).json({ ok: false, error: err.message });
    }
  });

  // AUTH: scoped credential verified in handler
  router.post("/api/concord-agents/mcp", (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    const secret = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const scope = verifyMcpCredential(db, secret);
    if (!scope) return res.status(401).json({ ok: false, error: "invalid_credential" });
    const business = getBusiness(db, scope.businessId);
    const action = String(req.body?.action || "summary");
    // Any businessId in the body is ignored: scope is the credential's.
    if (action === "profile") {
      return res.json({ ok: true, businessId: scope.businessId, tier: scope.tier,
        name: business.displayName, profile: publicProfileOf(business) });
    }
    if (action === "leads" || action === "escalations") {
      const col = action === "leads" ? "summary" : "message";
      const rows = db.prepare(`SELECT id, ${col} AS text, status, at
        FROM agent_${action} WHERE business_id = ? ORDER BY at DESC LIMIT 20`)
        .all(scope.businessId);
      return res.json({ ok: true, businessId: scope.businessId, tier: scope.tier, [action]: rows });
    }
    if (action !== "summary") {
      return res.status(400).json({ ok: false, error: "unknown_action" });
    }
    return res.json({ ok: true, businessId: scope.businessId, tier: scope.tier,
      name: business.displayName, status: business.status });
  });

  // AUTH: admin role middleware
  router.post("/api/concord-agents/businesses/:id/revoke-pairing-codes", admin, (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    res.json({ ok: true, revoked: revokePairingCodes(db, req.params.id) });
  });

  // AUTH: admin role middleware
  router.post("/api/concord-agents/mcp-credential/:id/revoke", admin, (req, res) => {
    if (!db) return res.status(503).json({ ok: false, error: "db_unavailable" });
    res.json({ ok: true, revoked: revokeMcpCredential(db, req.params.id) });
  });

  return router;
}
