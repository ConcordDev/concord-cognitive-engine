/**
 * Pre-launch traffic protection routes.
 *   GET  /api/capacity-status     public: is the packed gate on? (no counts)
 *   POST /api/waitlist            public capture for /packed (rate-limited)
 *   GET  /api/admin/founder-stats operator-only sign-up / return counts
 */
import express from "express";
import {
  WAITLIST_PATH,
  capacityGateEnabled,
  founderStats,
  joinWaitlist,
} from "../lib/launch-protection.js";

export default function createLaunchProtectionRouter({ db, requireRole, env = process.env } = {}) {
  const router = express.Router();
  const operatorOnly = typeof requireRole === "function"
    ? requireRole("owner", "admin", "founder", "sovereign")
    : (_req, res) => res.status(403).json({ ok: false, error: "admin only" });

  router.get("/capacity-status", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, packed: capacityGateEnabled(env), waitlistPath: WAITLIST_PATH });
  });

  // Anonymous by design — the whole point is capturing people who
  // cannot sign up yet. Validated, idempotent and rate-limited in
  // lib/launch-protection.js; the write-auth gate lists this exact path.
  // AUTH: public
  router.post("/waitlist", (req, res) => {
    const result = joinWaitlist(db, { contact: req.body?.contact, ip: req.ip });
    if (!result.ok) return res.status(result.status).json({ ok: false, error: result.error });
    // Same answer whether the contact was new or already listed, so the
    // endpoint cannot be used to test whether an email is on the list.
    return res.status(200).json({ ok: true });
  });

  router.get("/admin/founder-stats", operatorOnly, (_req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      return res.json({ ok: true, stats: founderStats(db) });
    } catch {
      return res.status(503).json({ ok: false, error: "stats unavailable" });
    }
  });

  return router;
}
