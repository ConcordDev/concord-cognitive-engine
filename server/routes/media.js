/**
 * Concord — Media Upload & Transcode Pipeline Routes
 *
 * Provides:
 *   POST /api/media/upload          - Multipart file upload, create media DTU
 *   POST /api/media/upload/url      - Remote URL ingest
 *   GET  /api/media/:id             - Get media DTU with streaming URLs
 *   GET  /api/media/:id/stream      - Stream media content (range requests, private)
 *   GET  /api/media/:id/preview     - Preview cut only (public-cacheable when eligible)
 *   GET  /api/media/:id/thumbnail   - Get thumbnail
 *   GET  /api/media/:id/manifest.m3u8 - HLS manifest
 *   POST /api/media/:id/transcode   - Trigger transcode to different quality
 *   GET  /api/media/feed            - Media feed (for-you, following, trending)
 *   POST /api/media/:id/view        - Record view
 *   POST /api/media/:id/like        - Like/unlike
 *   POST /api/media/:id/comment     - Add comment
 *   GET  /api/media/:id/comments    - Get comments
 *   DELETE /api/media/:id           - Delete media
 */

import express, { Router } from "express";
import * as fsp from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { asyncHandler } from "../lib/async-handler.js";
import { ValidationError, NotFoundError } from "../lib/errors.js";
import { validateSafeFetchUrl } from "../lib/ssrf-guard.js";
import { musicPilot } from "../lib/dtu-product.js";
import {
  createMediaDTU,
  getMediaDTU,
  getMediaDTUForViewer,
  canAccessMediaDTU,
  updateMediaDTU,
  deleteMediaDTU,
  recordView,
  toggleLike,
  addComment,
  getComments,
  initiateTranscode,
  generateThumbnail,
  generateHLSManifest,
  getMediaFeed,
  getPublicMediaCatalog,
  getMediaByAuthor,
  getMediaMetrics,
  detectMediaType,
  MEDIA_TYPES,
  QUALITY_PRESETS,
  MAX_FILE_SIZES,
} from "../lib/media-dtu.js";
import { storeArtifact, retrieveArtifact, isSupportedType } from "../lib/artifact-store.js";
import { AV_ACCEPTED_MIMES, canonicalMime, inferMime, sniffMatches, formatForMime } from "../lib/media-formats.js";
import { resolveAudioDurationSec } from "../lib/artifact-transcoder.js";
import { screenForPublish, screenLocalSync } from "../lib/content-safety/index.js";
import {
  normalizeTiers,
  pricedCreateOrCommercial,
  resolvePlaybackBuffer,
  sendRangedBuffer,
  sliceAnonymousPreview,
  ANON_PREVIEW_SECONDS,
  viewerMayStreamFull,
} from "../lib/media-preview-window.js";
import { PUBLIC_AUDIO_CACHE_CONTROL, PRIVATE_CACHE_CONTROL } from "../lib/launch-protection.js";

// Content types for derived thumbnail files served by GET /:id/thumbnail,
// keyed by file extension (the original-artifact case takes its type from
// the artifact descriptor instead).
const THUMBNAIL_CONTENT_TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

// A content-classifier / CSAM provider is configured → run the full async screen.
function _mediaProviderConfigured() {
  return !!(process.env.CONCORD_MODERATION_API_KEY || process.env.OPENAI_API_KEY || process.env.CONCORD_CSAM_PROVIDER);
}

// Single-segment GET paths that are routes of their own. `GET /:id` is registered before them, so without this
// guard Express matched "feed" / "metrics" / "constants" as a media id and answered 404 "Media not found"
// (the Discovery feed's GET /api/media/feed?tab=trending was a 404 for every caller). `next("route")` hands the
// request to the next matching route, which is the real handler.
const RESERVED_MEDIA_SEGMENTS = new Set(["feed", "public-feed", "metrics", "constants"]);
function _skipReservedMediaSegment(req, _res, next) {
  if (RESERVED_MEDIA_SEGMENTS.has(req.params.id)) return next("route");
  return next();
}

// Answers that depend on who is asking (privacy, liked state, feed
// personalization, preview vs full stream) are never stored, and any
// cache that sees them must key on the credentials that shaped them.
function _privateNoStore(res) {
  res.set("Cache-Control", "private, no-store");
  res.set("Vary", "Authorization, Cookie");
}

/**
 * Create the media routes router.
 * Follows the same pattern as film-studio and connective-tissue routes.
 *
 * @param {{ STATE: object }} deps - Dependencies injected from server.js
 * @returns {Router}
 */
// ── MIME Allowlist & Magic Bytes Validation ─────────────────────────────────
// Category 1 (Adversarial): Reject disallowed file types and detect MIME spoofing
// by comparing declared Content-Type against actual file magic bytes.

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
  // Every audio/video container (and the aliases browsers send for them,
  // e.g. audio/x-m4a, audio/x-wav, video/quicktime) comes from the shared
  // table in lib/media-formats.js so route, store and DTU lib agree.
  ...AV_ACCEPTED_MIMES,
  // audio/webm — the container MediaRecorder.getUserMedia produces in every
  // Chromium/Firefox browser (e.g. the podcast lens's in-browser recorder).
  // Same trusted container as the already-allowed video/webm, audio-only.
  'audio/webm',
  'application/pdf',
  'text/plain', 'text/markdown', 'text/csv',
  'application/json',
  'application/octet-stream', // fallback for unknown binary
]);

const MAGIC_BYTE_SIGNATURES = {
  'image/jpeg':  [[0xFF, 0xD8, 0xFF]],
  'image/png':   [[0x89, 0x50, 0x4E, 0x47]],
  'image/gif':   [[0x47, 0x49, 0x46, 0x38]],
  'image/webp':  [[0x52, 0x49, 0x46, 0x46]], // RIFF header
  // audio/video magic checks live in lib/media-formats.js (sniffMatches).
  'application/pdf': [[0x25, 0x50, 0x44, 0x46]],
};

/**
 * Validate a MIME type against the allowlist and optionally check magic bytes.
 * @param {string} mimeType - Declared MIME type
 * @param {string|Buffer|null} dataOrBuffer - Base64 string or Buffer of file data (first bytes suffice)
 * @returns {{ ok: boolean, error?: string }}
 */
function validateMediaMimeType(mimeType, dataOrBuffer) {
  if (!ALLOWED_UPLOAD_MIMES.has(mimeType)) {
    return { ok: false, error: `File type not allowed: ${mimeType}` };
  }
  if (formatForMime(mimeType)) {
    const head = typeof dataOrBuffer === 'string'
      ? Buffer.from(dataOrBuffer.slice(0, 100), 'base64')
      : (Buffer.isBuffer(dataOrBuffer) ? dataOrBuffer.subarray(0, 100) : null);
    if (head && head.length >= 2 && sniffMatches(mimeType, head) === false) {
      return { ok: false, error: `File content does not match declared type ${canonicalMime(mimeType)} (magic bytes mismatch)` };
    }
    return { ok: true };
  }
  const rules = MAGIC_BYTE_SIGNATURES[mimeType];
  if (rules && dataOrBuffer) {
    const buf = typeof dataOrBuffer === 'string'
      ? Buffer.from(dataOrBuffer.slice(0, 100), 'base64')
      : (Buffer.isBuffer(dataOrBuffer) ? dataOrBuffer.slice(0, 100) : null);
    if (buf && buf.length >= 2) {
      const matches = rules.some(magic =>
        magic.every((byte, i) => i < buf.length && buf[i] === byte)
      );
      if (!matches) {
        return { ok: false, error: 'File content does not match declared MIME type (magic bytes mismatch)' };
      }
    }
  }
  return { ok: true };
}

/**
 * Validate a URL to prevent SSRF attacks.
 * Thin wrapper around the shared ssrf-guard module — rejects private IPs,
 * CGNAT, IPv4-mapped IPv6, cloud metadata, decimal-encoded IPs, and
 * non-http(s) schemes. Also resolves DNS and rejects the URL if any
 * resolution lands in a reserved range.
 *
 * NOTE: this function is async now. Legacy callers that used it
 * synchronously must `await` the result.
 */
async function validateUrl(urlString) {
  const result = await validateSafeFetchUrl(urlString);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true };
}

// Raw upload transport cap (see POST /upload-raw). MAX_FILE_SIZES still applies per type.
const RAW_UPLOAD_LIMIT_BYTES = Number(process.env.CONCORD_MEDIA_UPLOAD_MAX_BYTES) || 200 * 1024 * 1024;

export default function createMediaRouter({ STATE }) {
  const router = Router();

  // ── Upload ────────────────────────────────────────────────────────────

  /**
   * POST /upload — Accept multipart file upload and create a media DTU.
   *
   * Since multer may not be installed, we accept JSON-based uploads with
   * base64-encoded data or file metadata. In production, this would use
   * multer for proper multipart handling.
   *
   * Body (JSON):
   *   - title: string (required)
   *   - description: string
   *   - mediaType: 'audio' | 'video' | 'image' | 'document' | 'stream'
   *   - mimeType: string
   *   - fileSize: number (bytes)
   *   - originalFilename: string
   *   - duration: number (seconds, for audio/video)
   *   - resolution: { width, height } (for video/image)
   *   - codec: string
   *   - bitrate: number
   *   - tags: string[]
   *   - privacy: 'public' | 'private' | 'followers-only'
   *   - tier: string
   *   - data: string (base64-encoded file data, optional)
   */
  router.post("/upload", asyncHandler(async (req, res) => {
    const authorId = req.user?.id;
    if (!authorId) return res.status(401).json({ ok: false, error: "Authentication required" });
    return uploadMedia(req, res, authorId, req.body || {}, null);
  }));

  /**
   * POST /upload-raw — the real upload transport for audio/video/anything big.
   * The request body IS the file (Content-Type = its MIME, empty/octet-stream
   * is fine: the extension + magic bytes decide). Metadata rides the query
   * string: title (required), filename, description, mediaType, duration,
   * codec, bitrate, tags (comma list), privacy, tier, tiers (JSON),
   * previewStart, previewDuration. No base64, no JSON cap, no sanitizer
   * truncation; cap is CONCORD_MEDIA_UPLOAD_MAX_BYTES (default 200 MB, which
   * sits under Cloudflare's 100 MB edge cap only for direct-to-origin use).
   */
  router.post(
    "/upload-raw",
    express.raw({ type: () => true, limit: RAW_UPLOAD_LIMIT_BYTES }),
    asyncHandler(async (req, res) => {
      const authorId = req.user?.id;
      if (!authorId) return res.status(401).json({ ok: false, error: "Authentication required" });
      const buf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buf || buf.length === 0) throw new ValidationError("empty upload body");
      const q = req.query || {};
      let tiers;
      if (q.tiers) { try { tiers = JSON.parse(String(q.tiers)); } catch { throw new ValidationError("tiers must be JSON"); } }
      const fields = {
        title: q.title,
        description: q.description,
        mediaType: q.mediaType,
        mimeType: req.headers?.["content-type"] || "",
        originalFilename: q.filename,
        duration: q.duration !== undefined ? Number(q.duration) : undefined,
        codec: q.codec,
        bitrate: q.bitrate !== undefined ? Number(q.bitrate) : undefined,
        tags: q.tags ? String(q.tags).split(",").map((t) => t.trim()).filter(Boolean) : undefined,
        privacy: q.privacy,
        tier: q.tier,
        previewStart: q.previewStart !== undefined ? Number(q.previewStart) : undefined,
        previewDuration: q.previewDuration !== undefined ? Number(q.previewDuration) : undefined,
        tiers,
      };
      return uploadMedia(req, res, authorId, fields, buf);
    }),
  );

  async function uploadMedia(req, res, authorId, fields, rawBuffer) {
    const {
      title,
      description,
      mediaType,
      mimeType: declaredMime,
      fileSize: declaredFileSize = 0,
      originalFilename,
      duration,
      resolution,
      codec,
      bitrate,
      tags,
      privacy,
      tier,
      data,
      previewStart,
      previewDuration,
      tiers,
    } = fields;
    let mimeType = declaredMime;

    if (!title) throw new ValidationError("title is required");

    // ── Bytes: raw body, or base64 `data` (small callers) ────────────────
    let audioBuffer = rawBuffer;
    if (!audioBuffer && data && typeof data === "string") {
      audioBuffer = Buffer.from(data, "base64");
      // Never silently keep a cut-off file. If fewer bytes arrived than the
      // client says it sent (the global sanitizer cuts every JSON string to
      // 10,000 chars = 7,500 bytes), refuse instead of storing a corrupt file.
      if (Number(declaredFileSize) > audioBuffer.length) {
        return res.status(413).json({
          ok: false,
          error: "upload_truncated",
          message: `Only ${audioBuffer.length} of ${Number(declaredFileSize)} bytes arrived. Use POST /api/media/upload-raw for files larger than a few KB.`,
          receivedBytes: audioBuffer.length,
          declaredBytes: Number(declaredFileSize),
        });
      }
    }
    const fileSize = audioBuffer ? audioBuffer.length : declaredFileSize;

    // ── MIME: canonicalise aliases; extension + magic bytes when the browser
    // sent nothing useful (empty / octet-stream) ────────────────────────────
    if (mimeType || audioBuffer) {
      mimeType = inferMime({ declared: mimeType, filename: originalFilename, buffer: audioBuffer });
    }
    if (mimeType) {
      const mimeCheck = validateMediaMimeType(mimeType, audioBuffer || null);
      if (!mimeCheck.ok) throw new ValidationError(mimeCheck.error);
    }

    // Auto-detect media type from MIME if not specified
    const resolvedMediaType = mediaType || (mimeType ? detectMediaType(mimeType) : null);
    if (!resolvedMediaType) {
      throw new ValidationError("mediaType or mimeType is required");
    }
    if (musicPilot() && mimeType && detectMediaType(mimeType) !== resolvedMediaType) {
      throw new ValidationError("Media type must match the uploaded file.");
    }
    const maxBytes = MAX_FILE_SIZES[resolvedMediaType];
    if (maxBytes && fileSize > maxBytes) {
      return res.status(413).json({
        ok: false, error: "file_too_large",
        message: `File is ${fileSize} bytes; the ${resolvedMediaType} limit is ${maxBytes} bytes.`,
        maxBytes,
      });
    }

    // #3 — content-safety screen before persisting. Sync local text checks always
    // run; the async classifier + CSAM hash-match run only when an external
    // provider is configured (no network/await in the default path).
    {
      const screenScope = privacy === "private" ? "personal" : "marketplace";
      const screenText = [title, description].filter(Boolean).join(" — ");
      const local = screenLocalSync(screenText, { targetScope: screenScope });
      if (!local.allowed) {
        return res.status(403).json({ ok: false, error: "content_blocked", reason: local.reason, flags: local.flags });
      }
      if (_mediaProviderConfigured()) {
        const screen = await screenForPublish(
          { text: screenText },
          {
            targetScope: screenScope,
            contentType: resolvedMediaType,
            mediaBuffer: audioBuffer,
            userId: authorId,
          },
        );
        if (!screen.allowed) {
          return res.status(403).json({ ok: false, error: "content_blocked", reason: screen.reason, flags: screen.flags });
        }
      }
    }

    // Persist the actual bytes via the content-addressed artifact-store
    // when a base64 body is supplied. Pre-fix the route discarded `data`
    // silently — frontend saw 201, but /stream returned 404 because no
    // bytes ever landed on disk. The artifactRef hash is then attached
    // to the media DTU so the stream + thumbnail endpoints can resolve.
    let artifactRef = null;
    if (audioBuffer) {
      try {
        const safeMime = mimeType && isSupportedType(mimeType)
          ? mimeType
          : "application/octet-stream";
        // storeArtifact returns the full artifactRef descriptor — diskPath,
        // compressedPath, hash, sizeBytes, derivatives, etc. retrieveArtifact
        // takes that same descriptor. We persist the whole thing on the
        // media DTU so /stream + /thumbnail can hand it straight back.
        artifactRef = await storeArtifact(
          `media-${authorId}-${Date.now()}`,
          audioBuffer,
          safeMime,
          originalFilename || "upload.bin",
        );
      } catch (err) {
        throw new ValidationError(`Failed to store media bytes: ${err?.message || err}`);
      }
    }

    const durationSec = await resolveAudioDurationSec({
      declared: duration,
      buffer: audioBuffer,
      mimeType,
      filePath: artifactRef?.diskPath || null,
    });

    const result = createMediaDTU(STATE, {
      authorId,
      title,
      description,
      mediaType: resolvedMediaType,
      mimeType,
      fileSize,
      originalFilename,
      duration: durationSec > 0 ? durationSec : undefined,
      resolution,
      codec,
      bitrate,
      tags,
      privacy: musicPilot() && resolvedMediaType === "audio" ? "private" : privacy,
      tier,
      artifactRef,
      previewStart,
      previewDuration,
      tiers: normalizeTiers(tiers),
    });

    if (!result.ok) {
      throw new ValidationError(result.error);
    }

    // Auto-generate thumbnail
    generateThumbnail(STATE, result.mediaDTU.id);

    // Auto-initiate transcode for audio/video
    if (resolvedMediaType === "audio" || resolvedMediaType === "video") {
      const defaultQualities = resolvedMediaType === "audio"
        ? ["medium", "high"]
        : ["720p", "1080p"];

      for (const quality of defaultQualities) {
        initiateTranscode(STATE, result.mediaDTU.id, quality);
      }
    }

    return res.status(201).json({
      ok: true,
      mediaDTU: result.mediaDTU,
    });
  }

  // ── Upload via URL ────────────────────────────────────────────────────

  /**
   * POST /upload/url — Ingest media from a remote URL.
   *
   * Body:
   *   - url: string (required) — URL of the media to ingest
   *   - title: string (required)
   *   - description: string
   *   - mediaType: string
   *   - tags: string[]
   *   - privacy: string
   */
  router.post("/upload/url", asyncHandler(async (req, res) => {
    // SECURITY: authorId comes ONLY from the authenticated session.
    // Previously we accepted `req.body.authorId` as a fallback, which let
    // unauthenticated callers forge attribution onto any user.
    const authorId = req.user?.id;
    if (!authorId) return res.status(401).json({ ok: false, error: "Authentication required" });

    const { url, title, description, mediaType, tags, privacy, tier } = req.body;

    if (!url) throw new ValidationError("url is required");
    if (!title) throw new ValidationError("title is required");

    // SSRF protection: resolve DNS, reject private ranges. Async.
    const urlCheck = await validateUrl(url);
    if (!urlCheck.ok) throw new ValidationError(urlCheck.error);

    // In production, we would fetch the URL, determine MIME type, file size, etc.
    // Here we create the media DTU with the URL as a storage reference.
    const resolvedMediaType = mediaType || "video";

    const result = createMediaDTU(STATE, {
      authorId,
      title,
      description,
      mediaType: resolvedMediaType,
      mimeType: resolvedMediaType === "video" ? "video/mp4" : `${resolvedMediaType}/unknown`,
      originalFilename: url.split("/").pop() || "remote-media",
      tags,
      privacy: musicPilot() && resolvedMediaType === "audio" ? "private" : privacy,
      tier,
    });

    if (!result.ok) {
      throw new ValidationError(result.error);
    }

    // Update storage ref to point to the remote URL
    result.mediaDTU.storageRef.remoteUrl = url;
    result.mediaDTU.storageRef.ingestStatus = "pending";

    // Generate thumbnail
    generateThumbnail(STATE, result.mediaDTU.id);

    res.status(201).json({
      ok: true,
      mediaDTU: result.mediaDTU,
      ingestStatus: "pending",
    });
  }));

  // ── Get Media DTU ─────────────────────────────────────────────────────

  /**
   * GET /:id — Get a media DTU with streaming URLs and engagement data.
   *
   * Enforces privacy: private uploads are only readable by their author,
   * followers-only uploads by the author or an active follower.
   */
  router.get("/:id", _skipReservedMediaSegment, asyncHandler(async (req, res) => {
    _privateNoStore(res);
    const viewerId = req.user?.id || null;
    const gated = getMediaDTUForViewer(STATE, req.params.id, viewerId);
    if (!gated.ok) {
      if (gated.status === 401) return res.status(401).json({ ok: false, error: gated.error });
      // 404 for both "not found" and "no access" to avoid leaking existence
      throw new NotFoundError("Media", req.params.id);
    }

    const mediaDTU = gated.mediaDTU;
    const userId = viewerId;

    // Build streaming URLs
    const streamingUrls = {
      stream: `/api/media/${mediaDTU.id}/stream`,
      preview: `/api/media/${mediaDTU.id}/preview`,
      thumbnail: mediaDTU.thumbnail ? `/api/media/${mediaDTU.id}/thumbnail` : null,
    };

    if (mediaDTU.mediaType === "video" || mediaDTU.mediaType === "stream") {
      streamingUrls.hlsManifest = `/api/media/${mediaDTU.id}/manifest.m3u8`;
    }

    // Check if user has liked
    const media = STATE._media;
    const liked = userId && media ? (media.likes.get(mediaDTU.id) || new Set()).has(userId) : false;

    res.json({
      ok: true,
      mediaDTU,
      streamingUrls,
      liked,
      availableQualities: mediaDTU.transcodeVariants
        .filter(v => v.ready)
        .map(v => v.quality),
    });
  }));


  // ── Preview ───────────────────────────────────────────────────────────

  /**
   * GET /:id/preview — the preview cut, and only the preview cut, for
   * every caller (signed in or out, share token or not). This is the one
   * media URL a shared cache may keep, and only when the track is public,
   * unpriced, unreviewed audio and the cut is strictly shorter than the
   * file. Because this URL never serves the full file, a cached preview
   * can never be served where the full file was expected — the main
   * /stream route below is private/no-store for everyone.
   * Non-public media 404s here; priced/reviewed/video/short media still
   * get their preview cut, but private/no-store.
   */
  router.get("/:id/preview", asyncHandler(async (req, res) => {
    res.set("Cache-Control", PRIVATE_CACHE_CONTROL);
    const gated = getMediaDTUForViewer(STATE, req.params.id, null);
    if (!gated.ok || (gated.mediaDTU.privacy || "public") !== "public") {
      return res.status(404).json({ ok: false, error: "preview_unavailable" });
    }
    const mediaDTU = gated.mediaDTU;
    const artifactRef = mediaDTU.storageRef?.artifactRef;
    if (!artifactRef?.diskPath) {
      return res.status(404).json({ ok: false, error: "preview_unavailable" });
    }
    const buffer = retrieveArtifact(mediaDTU.id, artifactRef);
    if (!buffer || !Buffer.isBuffer(buffer)) {
      return res.status(404).json({ ok: false, error: "preview_unavailable" });
    }
    if (mediaDTU.reviewedRelease && `sha256:${createHash("sha256").update(buffer).digest("hex")}` !== mediaDTU.reviewedDigest) {
      return res.status(409).json({ ok: false, error: "recording_version_mismatch" });
    }
    const contentType = artifactRef.type || mediaDTU.mimeType || "application/octet-stream";
    // Priced media: the creator's preview window binds first, then the
    // signed-out cap applies inside it, exactly as on /:id/stream, so this
    // URL never hands out more than the stream route would.
    let anonSource = buffer;
    let anonMeta = mediaDTU;
    if (pricedCreateOrCommercial(mediaDTU)) {
      const windowed = resolvePlaybackBuffer(buffer, mediaDTU, null, STATE);
      if (!windowed.ok) {
        return res.status(windowed.status).json({ ok: false, error: windowed.error });
      }
      anonSource = windowed.buffer;
      anonMeta = { ...mediaDTU, duration: Number(mediaDTU.previewDuration) || 0 };
    }
    const anon = sliceAnonymousPreview(anonSource, anonMeta);
    res.set({
      "X-Concord-Preview": "true",
      "X-Concord-Preview-Seconds": String(ANON_PREVIEW_SECONDS),
      "X-Concord-Preview-Method": anon.method,
      "X-Concord-Full-Requires": "sign-in",
    });
    const anyPrice = pricedCreateOrCommercial(mediaDTU)
      || (mediaDTU.tiers || []).some((t) => t?.enabled !== false && Number(t?.price) > 0)
      || Number(mediaDTU.priceCc) > 0;
    const publicAudio = !mediaDTU.reviewedRelease
      && !anyPrice
      && mediaDTU.mediaType === "audio"
      && String(contentType).startsWith("audio/")
      && anon.truncated
      && !req.user?.id
      && !req.query.share
      && !req.headers.authorization
      && !req.headers.cookie
      && !req.headers["x-api-key"];
    if (publicAudio) {
      const etag = `"${createHash("sha256").update(anon.buffer).digest("hex")}"`;
      return sendRangedBuffer(res, anon.buffer, contentType, req.headers.range, {
        cacheControl: PUBLIC_AUDIO_CACHE_CONTROL,
        etag,
        ifNoneMatch: req.headers["if-none-match"],
        ifRange: req.headers["if-range"],
      });
    }
    return sendRangedBuffer(res, anon.buffer, contentType, req.headers.range, { privateCache: true });
  }));

  // ── Stream ────────────────────────────────────────────────────────────

  /**
   * GET /:id/stream — Stream media content with range request support.
   *
   * In production, this would serve actual file bytes.
   * Here we return metadata about the stream and simulate range support.
   */
  router.get("/:id/stream", asyncHandler(async (req, res) => {
    // Every stream answer — bytes, errors, and the metadata-only
    // fallback — depends on the viewer, so nothing shared may store it.
    _privateNoStore(res);
    const viewerId = req.user?.id || null;
    const shareToken = typeof req.query.share === "string" ? req.query.share : null;
    const gated = getMediaDTUForViewer(STATE, req.params.id, viewerId, { shareToken });
    if (!gated.ok) {
      if (gated.status === 401) return res.status(401).json({ ok: false, error: gated.error });
      throw new NotFoundError("Media", req.params.id);
    }

    const mediaDTU = gated.mediaDTU;
    const quality = req.query.quality || "original";
    const artifactRef = mediaDTU.storageRef?.artifactRef;

    // Real bytes path: storageRef.artifactRef is the descriptor returned
    // by storeArtifact (diskPath / compressedPath / hash / sizeBytes).
    // retrieveArtifact decompresses and returns the raw Buffer.
    if (artifactRef && artifactRef.diskPath) {
      // retrieveArtifact returns null (not throws) when the file is missing,
      // so the if (buffer) guard below handles every miss path. Wrapping in
      // try/catch only masked debug signal; the fallback metadata path is
      // already the right behaviour for a missing artifact.
      const buffer = retrieveArtifact(mediaDTU.id, artifactRef);
      if (buffer && Buffer.isBuffer(buffer)) {
        if (mediaDTU.reviewedRelease && `sha256:${createHash("sha256").update(buffer).digest("hex")}` !== mediaDTU.reviewedDigest) {
          return res.status(409).json({ ok: false, error: "recording_version_mismatch" });
        }
        const contentType = artifactRef.type || mediaDTU.mimeType || "application/octet-stream";
        // Signed-out visitors get only the first ANON_PREVIEW_SECONDS of a PUBLIC
        // track/video (getMediaDTUForViewer above already refused anything not
        // public to an anonymous caller). The cut happens here, on the server,
        // and the ranged send below is applied to the cut buffer, so no Range
        // or repeated request can reach the rest. Signed-in viewers fall through
        // to the normal (owner / license / priced-tier) logic unchanged.
        // Cache policy set at handler start; sendRangedBuffer agrees.
        // A share link the maker made for this file: the whole file, to
        // whoever holds the link, never cached by anything shared.
        if (gated.viaShare && !pricedCreateOrCommercial(mediaDTU)) {
          return sendRangedBuffer(res, buffer, contentType, req.headers.range, { privateCache: true });
        }
        if (!viewerId && !(mediaDTU.reviewedRelease && pricedCreateOrCommercial(mediaDTU))) {
          // Priced media: the creator's preview window binds first, then
          // the signed-out cap applies inside it — an anonymous caller
          // never hears more than either limit allows.
          let anonSource = buffer;
          let anonMeta = mediaDTU;
          if (pricedCreateOrCommercial(mediaDTU)) {
            const windowed = resolvePlaybackBuffer(buffer, mediaDTU, viewerId, STATE);
            if (!windowed.ok) {
              return res.status(windowed.status).json({ ok: false, error: windowed.error });
            }
            anonSource = windowed.buffer;
            anonMeta = { ...mediaDTU, duration: Number(mediaDTU.previewDuration) || 0 };
          }
          const anon = sliceAnonymousPreview(anonSource, anonMeta);
          res.set({
            "X-Concord-Preview": "true",
            "X-Concord-Preview-Seconds": String(ANON_PREVIEW_SECONDS),
            "X-Concord-Preview-Method": anon.method,
            "X-Concord-Full-Requires": "sign-in",
          });
          // Preview bytes on the main route stay private; the
          // shareable copy lives at /:id/preview.
          return sendRangedBuffer(res, anon.buffer, contentType, req.headers.range, { privateCache: true });
        }
        const resolved = resolvePlaybackBuffer(buffer, mediaDTU, viewerId, STATE);
        if (!resolved.ok) {
          return res.status(resolved.status).json({ ok: false, error: resolved.error });
        }
        if (resolved.preview) {
          res.set({ "X-Concord-Preview": "true", "X-Concord-Full-Requires": "license" });
        }
        // Never stored, shared or private: the same URL serves a 30 s
        // preview signed-out, a priced preview to a non-licensee, and
        // the full file to the owner/licensee/follower — and privacy or
        // price can change under a cached copy.
        return sendRangedBuffer(res, resolved.buffer, contentType, req.headers.range, {
          privateCache: true,
          cacheControl: PRIVATE_CACHE_CONTROL,
        });
      }
    }

    if (mediaDTU.reviewedRelease) return res.status(503).json({ ok: false, error: "recording_unavailable" });
    // Priced Create/Commercial with no bytes on disk must not fall through to
    // a metadata body that describes the full file to a non-licensee.
    if (pricedCreateOrCommercial(mediaDTU) && !viewerMayStreamFull(STATE, mediaDTU, viewerId)) {
      return res.status(403).json({ ok: false, error: "license_required" });
    }

    // Metadata-only fallback for legacy / unsigned media DTUs that were
    // created before artifact-store wiring.
    const fileSize = mediaDTU.fileSize || 1024 * 1024;
    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      const chunkSize = end - start + 1;
      res.status(206).json({
        ok: true,
        streaming: true,
        mediaId: mediaDTU.id,
        quality,
        range: { start, end, total: fileSize },
        chunkSize,
        contentType: mediaDTU.mimeType,
        note: "Metadata-only — no artifactRef on this media DTU",
      });
    } else {
      res.json({
        ok: true,
        streaming: true,
        mediaId: mediaDTU.id,
        quality,
        fileSize,
        contentType: mediaDTU.mimeType,
        duration: mediaDTU.duration,
        note: "Metadata-only — no artifactRef on this media DTU",
      });
    }
  }));

  // ── Thumbnail ─────────────────────────────────────────────────────────

  /**
   * GET /:id/thumbnail — Serve the media DTU's thumbnail bytes.
   *
   * The thumbnail is whatever artifact-store actually produced when the
   * media bytes were stored: the original file for images, an ffmpeg
   * poster frame for video, a waveform/preview file where one was
   * honestly derivable. That path lives on the server-generated artifact
   * descriptor (storageRef.artifactRef.thumbnail) and is the only path
   * this endpoint will read — the DTU's `thumbnail` field is user-settable
   * via the update whitelist, so it is treated as a display hint only and
   * never as a filesystem path. When no real thumbnail exists (legacy
   * metadata-only DTUs, media whose bytes never landed, types with no
   * honest derivative) the answer is a named 404, not a JSON note
   * describing bytes that were never served.
   */
  router.get("/:id/thumbnail", asyncHandler(async (req, res) => {
    _privateNoStore(res);
    const viewerId = req.user?.id || null;
    const gated = getMediaDTUForViewer(STATE, req.params.id, viewerId);
    if (!gated.ok) {
      if (gated.status === 401) return res.status(401).json({ ok: false, error: gated.error });
      throw new NotFoundError("Media", req.params.id);
    }

    const mediaDTU = gated.mediaDTU;
    if (!mediaDTU.thumbnail) {
      // Adopt the real artifact thumbnail onto the DTU, if one exists, so
      // the listing field names something true. Ignored when none exists.
      generateThumbnail(STATE, mediaDTU.id);
    }

    const artifactRef = mediaDTU.storageRef?.artifactRef;
    const thumbPath = artifactRef?.thumbnail || null;
    if (thumbPath) {
      // For images artifact-store sets the "thumbnail" to the full original. Serving that whole file
      // would hand a non-licensee what /stream withholds, so the licence gate applies to it too.
      // Derived poster/waveform thumbnails (a different file) stay servable.
      if (thumbPath === artifactRef.diskPath
        && pricedCreateOrCommercial(mediaDTU)
        && !viewerMayStreamFull(STATE, mediaDTU, viewerId)) {
        return res.status(403).json({ ok: false, error: "license_required" });
      }
      try {
        const buffer = await fsp.readFile(thumbPath);
        const contentType = thumbPath === artifactRef.diskPath
          ? (artifactRef.type || mediaDTU.mimeType || "application/octet-stream")
          : (THUMBNAIL_CONTENT_TYPES[path.extname(thumbPath).toLowerCase()] || "application/octet-stream");
        return sendRangedBuffer(res, buffer, contentType, req.headers.range, { privateCache: true });
      } catch {
        // The descriptor names a file that is gone — fall through to the
        // honest 404 rather than serving a note about it.
      }
    }
    return res.status(404).json({ ok: false, error: "no_thumbnail_available" });
  }));

  // ── HLS Manifest ─────────────────────────────────────────────────────

  /**
   * GET /:id/manifest.m3u8 — Get HLS master playlist.
   */
  router.get("/:id/manifest.m3u8", asyncHandler(async (req, res) => {
    _privateNoStore(res);
    const viewerId = req.user?.id || null;
    const gated = getMediaDTUForViewer(STATE, req.params.id, viewerId);
    if (!gated.ok) {
      if (gated.status === 401) return res.status(401).json({ ok: false, error: gated.error });
      throw new NotFoundError("Media", req.params.id);
    }

    const result = generateHLSManifest(STATE, req.params.id);
    if (!result.ok) {
      throw new ValidationError(result.error);
    }

    res.set("Content-Type", result.contentType);
    res.send(result.manifest);
  }));

  // ── Transcode ─────────────────────────────────────────────────────────

  /**
   * POST /:id/transcode — Trigger transcode to a specific quality preset.
   *
   * Body:
   *   - quality: string (e.g., '720p', '1080p', 'high', 'medium')
   */
  // AUTH: prod-write-mw — productionWriteAuthMiddleware (server.js:5808) enforces req.user for all writes in production
  router.post("/:id/transcode", asyncHandler(async (req, res) => {
    const { quality } = req.body;
    if (!quality) throw new ValidationError("quality is required");

    const result = initiateTranscode(STATE, req.params.id, quality);
    if (!result.ok) {
      if (result.error === "Media not found") throw new NotFoundError("Media", req.params.id);
      throw new ValidationError(result.error);
    }

    res.status(202).json({
      ok: true,
      job: result.job,
    });
  }));

  // ── Media Feed ────────────────────────────────────────────────────────

  /**
   * GET /feed — Get media feed.
   *
   * Query params:
   *   - tab: 'for-you' | 'following' | 'trending' (default: 'for-you')
   *   - mediaType: filter by type
   *   - limit: number (default: 20)
   *   - offset: number (default: 0)
   */
  /**
   * GET /public-feed — signed-out-safe catalog for the Music / Market visitor browse.
   * Public items only, whitelisted fields (see getPublicMediaCatalog). Same answer whether or
   * not the caller is signed in, so it can never leak more to a member than to a visitor.
   * Registered before "/:id" routes; "public-feed" is also a reserved media segment.
   */
  router.get("/public-feed", asyncHandler(async (req, res) => {
    const { tab, mediaType, q, limit, offset } = req.query;
    res.set("Cache-Control", "public, max-age=30, s-maxage=30");
    res.json(getPublicMediaCatalog(STATE, { tab, mediaType, q, limit, offset }));
  }));

  router.get("/feed", asyncHandler(async (req, res) => {
    _privateNoStore(res);

    // eslint-disable-next-line no-restricted-syntax
    const userId = req.user?.id || req.query.userId || "anonymous"; // safe: public-filter
    const { tab, mediaType, limit, offset } = req.query;

    const result = getMediaFeed(STATE, userId, {
      tab,
      mediaType,
      limit: limit ? parseInt(limit) : 20,
      offset: offset ? parseInt(offset) : 0,
    });

    res.json(result);
  }));

  // ── Views ─────────────────────────────────────────────────────────────

  /**
   * POST /:id/view — Record a view on media.
   */
  router.post("/:id/view", asyncHandler(async (req, res) => {
    // SECURITY: identity from authenticated session only. Anonymous views
    // are bucketed per-IP so a caller can't forge someone else's userId
    // by sending it in the body.
    const userId = req.user?.id || `anon-${req.ip}`;

    const result = recordView(STATE, req.params.id, userId);
    if (!result.ok) {
      if (result.error === "Media not found") throw new NotFoundError("Media", req.params.id);
      throw new ValidationError(result.error);
    }

    res.json(result);
  }));

  // ── Likes ─────────────────────────────────────────────────────────────

  /**
   * POST /:id/like — Toggle like on media.
   */
  router.post("/:id/like", asyncHandler(async (req, res) => {
    // SECURITY: userId always comes from the authenticated session.
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ ok: false, error: "Authentication required" });

    const result = toggleLike(STATE, req.params.id, userId);
    if (!result.ok) {
      if (result.error === "Media not found") throw new NotFoundError("Media", req.params.id);
      throw new ValidationError(result.error);
    }

    res.json(result);
  }));

  // ── Comments ──────────────────────────────────────────────────────────

  /**
   * POST /:id/comment — Add a comment.
   *
   * Body:
   *   - text: string (required)
   */
  router.post("/:id/comment", asyncHandler(async (req, res) => {
    _privateNoStore(res);
    // SECURITY: userId always comes from the authenticated session.
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ ok: false, error: "Authentication required" });
    // Commenting requires the same access as reading the media: a
    // stranger cannot post into (or probe) a private item's thread.
    const gated = getMediaDTUForViewer(STATE, req.params.id, userId);
    if (!gated.ok) {
      if (gated.status === 401) return res.status(401).json({ ok: false, error: gated.error });
      throw new NotFoundError("Media", req.params.id);
    }

    const { text } = req.body;
    if (!text) throw new ValidationError("Comment text is required");

    const result = addComment(STATE, req.params.id, userId, text);
    if (!result.ok) {
      if (result.error === "Media not found") throw new NotFoundError("Media", req.params.id);
      throw new ValidationError(result.error);
    }

    res.status(201).json(result);
  }));

  /**
   * GET /:id/comments — Get comments on media.
   *
   * Query params:
   *   - limit: number (default: 50)
   *   - offset: number (default: 0)
   */
  router.get("/:id/comments", asyncHandler(async (req, res) => {
    // Comments inherit the media's privacy: private/followers-only
    // threads are readable only by viewers who may access the media.
    // The answer depends on the viewer, so it is never stored.
    _privateNoStore(res);
    const viewerId = req.user?.id || null;
    const gated = getMediaDTUForViewer(STATE, req.params.id, viewerId);
    if (!gated.ok) {
      if (gated.status === 401) return res.status(401).json({ ok: false, error: gated.error });
      throw new NotFoundError("Media", req.params.id);
    }
    const { limit, offset } = req.query;

    const result = getComments(STATE, req.params.id, {
      limit: limit ? parseInt(limit) : 50,
      offset: offset ? parseInt(offset) : 0,
    });

    if (!result.ok) {
      if (result.error === "Media not found") throw new NotFoundError("Media", req.params.id);
      throw new ValidationError(result.error);
    }

    res.json(result);
  }));

  // ── Delete ────────────────────────────────────────────────────────────

  /**
   * DELETE /:id — Delete a media DTU.
   */
  router.delete("/:id", asyncHandler(async (req, res) => {
    // SECURITY: authorId from authenticated session — never from body.
    // The caller's ability to delete is enforced inside deleteMediaDTU()
    // which checks `dtu.author === authorId`.
    const authorId = req.user?.id;
    if (!authorId) return res.status(401).json({ ok: false, error: "Authentication required" });

    const result = deleteMediaDTU(STATE, req.params.id, authorId);
    if (!result.ok) {
      // Respond here. Throwing used to fall through to a later error
      // handler that res.json()'d without a status, so DELETE came back
      // HTTP 200 {ok:false} and the client treated the row as gone.
      const error = result.error || "delete_failed";
      if (error === "Media not found") return res.status(404).json({ ok: false, error });
      if (/authorized|forbidden|permission/i.test(error)) return res.status(403).json({ ok: false, error });
      return res.status(422).json({ ok: false, error });
    }

    res.json(result);
  }));

  // ── Author Media ──────────────────────────────────────────────────────

  /**
   * GET /author/:authorId — Get all media by a specific author.
   */
  router.get("/author/:authorId", asyncHandler(async (req, res) => {
    _privateNoStore(res);
    const viewerId = req.user?.id;
    const { limit, offset } = req.query;

    const result = getMediaByAuthor(STATE, req.params.authorId, {
      viewerId,
      limit: limit ? parseInt(limit) : 20,
      offset: offset ? parseInt(offset) : 0,
    });

    res.json(result);
  }));

  // ── Metrics ───────────────────────────────────────────────────────────

  /**
   * GET /metrics — Get media system metrics.
   */
  router.get("/metrics", asyncHandler(async (_req, res) => {
    // Aggregates count private media too; never stored shared.
    _privateNoStore(res);
    const result = getMediaMetrics(STATE);
    res.json(result);
  }));

  // ── Constants ─────────────────────────────────────────────────────────

  /**
   * GET /constants — Get media system constants.
   */
  router.get("/constants", (_req, res) => {
    // Truly static, viewer-independent: short shared caching is safe.
    res.set("Cache-Control", "public, max-age=300, s-maxage=300");
    res.json({
      mediaTypes: MEDIA_TYPES,
      qualityPresets: QUALITY_PRESETS,
      maxFileSizes: MAX_FILE_SIZES,
    });
  });

  return router;
}
