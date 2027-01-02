import express from "express";
import { qrSvgDataUrl } from "../lib/qr-svg.js";
import { consumePwaPairing, issuePwaPairing } from "../lib/pwa-pairing.js";

const SITE_URL = "https://concord-os.org";

function validReturnTo(raw) {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return "/hub";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/hub";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return "/hub";
  const path = raw.split(/[?#]/)[0];
  if (["/login", "/register", "/signup", "/onboarding"].some((prefix) =>
    path === prefix || path.startsWith(`${prefix}/`))) return "/hub";
  return raw;
}

export function createPwaPairingRouter({
  AuthDB,
  requireAuth,
  createToken,
  createRefreshToken,
  setAuthCookie,
  setRefreshCookie,
  jwt,
  refreshFamilies,
  auditLog = () => {},
  issuePairing = issuePwaPairing,
  consumePairing = consumePwaPairing,
} = {}) {
  const router = express.Router();
  const auth = requireAuth();

  router.post("/start", auth, async (req, res) => {
    const issuedPair = issuePairing({ userId: req.user?.id, source: req.ip });
    if (!issuedPair.ok) {
      return res.status(issuedPair.status || 400).json(issuedPair);
    }
    const next = validReturnTo(req.body?.next);
    const pairUrl = new URL("/download", SITE_URL);
    pairUrl.searchParams.set("pair", issuedPair.code);
    pairUrl.searchParams.set("next", next);
    let pairQr = qrSvgDataUrl(pairUrl.toString(), { scale: 6, border: 3 });
    if (!pairQr) {
      const QRCode = (await import("qrcode")).default;
      pairQr = await QRCode.toDataURL(pairUrl.toString(), { margin: 2, width: 320 });
    }
    return res.json({
      ok: true,
      code: issuedPair.code,
      expiresAt: new Date(issuedPair.expiresAt).toISOString(),
      pairUrl: pairUrl.toString(),
      pairQr,
    });
  });

  router.post("/claim", (req, res) => {
    const claimed = consumePairing({
      code: req.body?.code,
      source: req.ip || req.socket?.remoteAddress || "unknown",
    });
    if (!claimed.ok) return res.status(claimed.status || 401).json(claimed);

    const user = AuthDB.getUser(claimed.userId);
    if (!user) {
      return res.status(401).json({
        ok: false,
        code: "invalid_pairing_code",
        error: "That pairing code is invalid or expired.",
      });
    }

    const token = createToken(user.id);
    const refreshToken = createRefreshToken(user.id);
    setAuthCookie(res, token, req);
    if (refreshToken) setRefreshCookie(res, refreshToken, req);
    try {
      const decoded = jwt.decode(refreshToken);
      if (decoded?.family) {
        refreshFamilies.set(decoded.family, {
          userId: user.id,
          currentJti: decoded.jti,
          rotatedAt: Date.now(),
        });
      }
    } catch { /* login still succeeds; family tracking is best-effort */ }
    auditLog("auth", "pwa_pairing_claimed", {
      userId: user.id,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
    });
    return res.json({ ok: true });
  });

  return router;
}
