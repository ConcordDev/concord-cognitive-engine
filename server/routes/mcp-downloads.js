// Signed download of a large MCP tool result, plus owner revocation.
//
// GET /api/mcp/downloads/:id?exp=<epoch-ms>&sig=<hmac>
// The signed URL is the credential: the HMAC binds the download id,
// its expiry, and the owner it was minted for (verified in
// lib/mcp-result-downloads.js, timing-safe). Tampered, expired, and
// revoked links all answer the same 404. The payload is the full
// tool result exactly as stored in SQL, served as a JSON attachment
// with private, no-store caching. HEAD verifies and answers headers
// without counting as a download. An optional trailing slash behaves
// identically on both routes (and in the server.js auth exemption,
// which covers GET/HEAD only).
//
// DELETE /api/mcp/downloads/:id
// Revokes the download. Behind normal session auth (requireAuth,
// injected by server.js) and owner-only: cross-owner, unknown,
// already-revoked, and malformed ids all answer the same 404, so the
// endpoint is not an oracle for other owners' downloads. DELETE is
// deliberately NOT in any login/bot/write-auth exemption — only the
// signed GET/HEAD fetch is.
//
// The caller supplies the rate-limit middleware.

import express from "express";
import { fetchMcpDownload, revokeMcpDownload } from "../lib/mcp-result-downloads.js";

export default function createMcpDownloadRouter({ db, readLimit, writeLimit, requireAuth } = {}) {
  const router = express.Router();
  const read = readLimit || ((_req, _res, next) => next());
  const write = writeLimit || read;
  // requireAuth is polymorphic in server.js (factory or middleware).
  // Without an injected one, fail closed on req.user so revocation is
  // never anonymous even if a mount forgets to pass it.
  const auth = typeof requireAuth === "function"
    ? (requireAuth.length === 0 ? requireAuth() : requireAuth)
    : (req, res, next) => (req.user?.id
      ? next()
      : res.status(401).json({ ok: false, error: "Unauthorized" }));

  // AUTH: signed-url — the HMAC signature in the query is the credential,
  // verified in the handler; no session exists to check.
  router.get("/api/mcp/downloads/:id", read, (req, res) => {
    let out;
    try {
      out = fetchMcpDownload(db, {
        id: req.params.id,
        exp: req.query?.exp,
        sig: req.query?.sig,
        countDownload: req.method !== "HEAD",
      });
    } catch {
      out = { ok: false };
    }
    if (!out.ok) {
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(404).json({ ok: false, error: "not_found" });
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="concord-mcp-result-${out.id}.json"`);
    res.setHeader("Content-Length", String(out.bytes));
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.send(out.payloadJson);
  });

  router.delete("/api/mcp/downloads/:id", write, auth, (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const ownerId = req.user?.id;
    // AUTH_MODE=public lets requireAuth pass anonymous callers; a
    // revocation still needs a real owner to bind to.
    if (!ownerId) {
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
    let out;
    try {
      out = revokeMcpDownload(db, { id: req.params.id, ownerId });
    } catch {
      out = { ok: false };
    }
    if (!out.ok) {
      return res.status(404).json({ ok: false, error: "not_found" });
    }
    return res.json({ ok: true, id: req.params.id, revoked: true });
  });

  return router;
}
