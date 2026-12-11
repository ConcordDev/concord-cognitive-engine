/**
 * Studio share links — public listen-and-download links for library sounds.
 *
 * Mounts under /api/studio next to routes/studio.js:
 *   POST   /shares                 — make (or return) a link for one of your sounds  { dtuId }
 *   GET    /shares                 — your live links
 *   DELETE /shares/:token          — stop a link
 *   GET    /shared/:token          — public: what the link points at (title, bpm, key)
 *   GET    /shared/:token/audio    — public: the file (Range for seeking, ?download=1 to save)
 *
 * The two public GETs need no account: anonymous GETs under /api/studio pass
 * the auth gate, and the token (144 random bits) is the only access control.
 * Logic lives in lib/studio-share-links.js.
 */

import express, { Router } from "express";
import fs from "fs";
import expressRateLimit from "express-rate-limit";
import {
  createSqliteShareStore, createShareLink, revokeShareLink, listShareLinks,
  resolveShareLink, publicShareView, parseByteRange, contentDisposition,
} from "../lib/studio-share-links.js";

/**
 * @param {object} deps
 * @param {object} [deps.store]      share store; defaults to SQLite on deps.db
 * @param {object} [deps.db]
 * @param {Function} deps.requireAuth
 * @param {(id: string) => object|null} deps.getDtu
 * @param {(dtu: object) => boolean} [deps.isShadow]
 * @param {(id: string, artifact: object) => Buffer|null} deps.readArtifact
 * @param {boolean} [deps.rateLimit=true]
 */
export function createStudioShareRouter(deps) {
  const router = Router();
  const store = deps.store || createSqliteShareStore(deps.db);
  const { requireAuth, getDtu, readArtifact } = deps;
  const isShadow = deps.isShadow || (() => false);
  const userIdOf = (req) => req.user?.id || null;

  const limit = (max, prefix) => (deps.rateLimit === false
    ? (_req, _res, next) => next()
    : expressRateLimit({
      windowMs: 60_000, max, standardHeaders: true, legacyHeaders: false,
      keyGenerator: (req) => `${prefix}:${req.user?.id || req.ip || "anon"}`,
      message: { ok: false, error: "Too many requests" },
    }));
  const writeLimit = limit(60, "studio-share-w");
  const publicLimit = limit(240, "studio-share-r");

  const send = (res, r, extra = {}) => {
    const { status, ...body } = r;
    return res.status(status || 200).json({ ...body, ...extra });
  };

  router.post("/shares", requireAuth(), writeLimit, express.json({ limit: "4kb" }), (req, res) => {
    try {
      const dtuId = String(req.body?.dtuId || "");
      const dtu = dtuId ? getDtu(dtuId) : null;
      const r = createShareLink(store, { dtu: dtu && !isShadow(dtu) ? dtu : null, userId: userIdOf(req) });
      if (!r.ok) return send(res, r);
      return send(res, r, { dtuId, path: `/share/sound/${r.token}` });
    } catch (err) {
      console.error("[studio-share] POST /shares error:", err?.message || err);
      res.status(500).json({ ok: false, error: "An unexpected error occurred" });
    }
  });

  router.get("/shares", requireAuth(), (req, res) => {
    try {
      return send(res, listShareLinks(store, { userId: userIdOf(req) }));
    } catch (err) {
      console.error("[studio-share] GET /shares error:", err?.message || err);
      res.status(500).json({ ok: false, error: "An unexpected error occurred" });
    }
  });

  router.delete("/shares/:token", requireAuth(), writeLimit, (req, res) => {
    try {
      return send(res, revokeShareLink(store, { token: req.params.token, userId: userIdOf(req) }));
    } catch (err) {
      console.error("[studio-share] DELETE /shares error:", err?.message || err);
      res.status(500).json({ ok: false, error: "An unexpected error occurred" });
    }
  });

  router.get("/shared/:token", publicLimit, (req, res) => {
    try {
      const r = resolveShareLink(store, req.params.token, { getDtu, isShadow });
      res.setHeader("Cache-Control", "no-store");
      if (!r.ok) return send(res, r);
      return res.json({ ok: true, sound: publicShareView(r.dtu, r.row) });
    } catch (err) {
      console.error("[studio-share] GET /shared error:", err?.message || err);
      res.status(500).json({ ok: false, error: "An unexpected error occurred" });
    }
  });

  router.get("/shared/:token/audio", publicLimit, async (req, res) => {
    try {
      const r = resolveShareLink(store, req.params.token, { getDtu, isShadow });
      res.setHeader("Cache-Control", "no-store");
      if (!r.ok) return send(res, r);
      const a = r.dtu.artifact;
      let rawOnly = false;
      let size = null;
      if (a.diskPath && !a.compressedPath) {
        try { size = (await fs.promises.stat(a.diskPath)).size; rawOnly = true; } catch { rawOnly = false; }
      }
      const buf = rawOnly ? null : readArtifact(String(r.dtu.id), a);
      const total = rawOnly ? size : buf?.length;
      if (!total) return res.status(410).json({ ok: false, error: "sound_unavailable" });

      const filename = a.filename || `${r.dtu.title || "sound"}`;
      res.setHeader("Content-Type", a.type || "application/octet-stream");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Disposition", contentDisposition(req.query.download === "1" ? "attachment" : "inline", filename));

      const range = parseByteRange(req.headers.range, total);
      if (range === "unsatisfiable") {
        res.setHeader("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }
      if (range) {
        res.status(206);
        res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${total}`);
        res.setHeader("Content-Length", String(range.end - range.start + 1));
        if (rawOnly) return fs.createReadStream(a.diskPath, { start: range.start, end: range.end }).pipe(res);
        return res.end(buf.subarray(range.start, range.end + 1));
      }
      res.setHeader("Content-Length", String(total));
      if (rawOnly) return fs.createReadStream(a.diskPath).pipe(res);
      return res.end(buf);
    } catch (err) {
      console.error("[studio-share] GET /shared/audio error:", err?.message || err);
      if (!res.headersSent) res.status(500).json({ ok: false, error: "An unexpected error occurred" });
    }
  });

  return router;
}

export default createStudioShareRouter;
