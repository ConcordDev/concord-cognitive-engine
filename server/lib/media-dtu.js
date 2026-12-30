/**
 * Concord — Media DTU Architecture
 *
 * Extends the DTU system with media-specific fields and helpers for
 * audio, video, image, document, and live stream content types.
 *
 * Media DTUs wrap standard DTUs with additional metadata:
 *   - mediaType, duration, resolution, codec, bitrate
 *   - thumbnail generation and storage
 *   - HLS manifest references for streaming
 *   - Transcode pipeline status tracking
 *   - Storage tier management (hot/warm/cold)
 *   - Engagement tracking (views, likes, comments)
 */

import { randomUUID } from "node:crypto";
import { distribution, mayListen, musicPilot } from "./dtu-product.js";
import {
  mediaDatabase,
  persistMediaIndex,
  deleteMediaIndex,
  loadMediaIndex,
  loadAllMediaIndex,
} from "./media-index-store.js";
import { purgePreviewCache } from "./launch-protection.js";

// ── Constants ─────────────────────────────────────────────────────────────

export const MEDIA_TYPES = ["audio", "video", "image", "document", "model", "stream"];

export const TRANSCODE_STATUSES = ["pending", "processing", "ready", "failed"];

export const STORAGE_TIERS = ["hot", "warm", "cold"];

export const MEDIA_MIME_MAP = {
  audio: ["audio/mpeg", "audio/wav", "audio/aiff", "audio/ogg", "audio/flac", "audio/aac", "audio/mp4", "audio/webm"],
  video: ["video/mp4", "video/webm", "video/ogg", "video/quicktime", "video/x-m4v", "video/x-matroska"],
  image: ["image/jpeg", "image/png", "image/gif", "image/webp", "image/svg+xml", "image/avif"],
  document: ["application/pdf", "text/plain", "text/markdown", "application/epub+zip"],
  model: ["model/gltf-binary", "model/gltf+json"],
  stream: ["application/x-mpegURL", "application/vnd.apple.mpegurl"],
};

export const QUALITY_PRESETS = {
  audio: {
    low: { bitrate: 64000, codec: "aac", sampleRate: 22050 },
    medium: { bitrate: 128000, codec: "aac", sampleRate: 44100 },
    high: { bitrate: 256000, codec: "aac", sampleRate: 48000 },
    lossless: { bitrate: 1411000, codec: "flac", sampleRate: 96000 },
  },
  video: {
    "360p": { width: 640, height: 360, bitrate: 800000, codec: "h264" },
    "480p": { width: 854, height: 480, bitrate: 1500000, codec: "h264" },
    "720p": { width: 1280, height: 720, bitrate: 3000000, codec: "h264" },
    "1080p": { width: 1920, height: 1080, bitrate: 6000000, codec: "h264" },
    "4k": { width: 3840, height: 2160, bitrate: 15000000, codec: "h265" },
  },
};

export const MAX_FILE_SIZES = {
  audio: 500 * 1024 * 1024,     // 500MB
  video: 5 * 1024 * 1024 * 1024, // 5GB
  image: 50 * 1024 * 1024,      // 50MB
  document: 100 * 1024 * 1024,  // 100MB
  model: 50 * 1024 * 1024,       // 50MB — a decimated TRELLIS GLB is well under this
  stream: 0, // streams are unbounded
};

// ── Media State ───────────────────────────────────────────────────────────

function getMediaState(STATE) {
  if (!STATE._media) {
    STATE._media = {
      mediaDTUs: new Map(),        // mediaId -> media DTU object
      mediaBlobs: new Map(),       // mediaId -> Buffer (actual file binary data)
      views: new Map(),            // mediaId -> Set<userId>
      likes: new Map(),            // mediaId -> Set<userId>
      comments: new Map(),         // mediaId -> comment[]
      transcodeJobs: new Map(),    // jobId -> { mediaId, status, progress, quality }
      storageStats: {
        totalSize: 0,
        hotTierSize: 0,
        warmTierSize: 0,
        coldTierSize: 0,
      },
      metrics: {
        totalUploads: 0,
        totalViews: 0,
        totalLikes: 0,
        totalComments: 0,
        totalTranscodes: 0,
        activeStreams: 0,
      },
    };
  }
  return STATE._media;
}

// ── Media DTU CRUD ────────────────────────────────────────────────────────

/**
 * Create a new media DTU with media-specific metadata.
 *
 * @param {object} STATE - Global application state
 * @param {object} params - Media creation parameters
 * @param {string} params.authorId - ID of the uploading user
 * @param {string} params.title - Content title
 * @param {string} params.description - Content description
 * @param {string} params.mediaType - One of MEDIA_TYPES
 * @param {string} params.mimeType - MIME type of the uploaded file
 * @param {number} [params.duration] - Duration in seconds (audio/video)
 * @param {object} [params.resolution] - { width, height } (video/image)
 * @param {string} [params.codec] - Media codec
 * @param {number} [params.bitrate] - Bitrate in bps
 * @param {number} [params.fileSize] - File size in bytes
 * @param {string} [params.originalFilename] - Original uploaded filename
 * @param {string[]} [params.tags] - Content tags
 * @param {string} [params.privacy] - 'public' | 'private' | 'followers-only'
 * @param {string} [params.tier] - DTU tier
 * @returns {{ ok: boolean, mediaDTU?: object, error?: string }}
 */
export function createMediaDTU(STATE, params) {
  const media = getMediaState(STATE);

  const {
    authorId,
    title,
    description = "",
    mediaType,
    mimeType,
    duration,
    resolution,
    codec,
    bitrate,
    fileSize = 0,
    originalFilename = "",
    tags = [],
    privacy = "public",
    tier = "regular",
    previewStart = 0,
    previewDuration = 0,
    tiers = [],
    licensedUserIds = [],
  } = params;

  // Validate
  if (!authorId) return { ok: false, error: "authorId is required" };
  if (!title) return { ok: false, error: "title is required" };
  if (!mediaType || !MEDIA_TYPES.includes(mediaType)) {
    return { ok: false, error: `Invalid mediaType. Must be one of: ${MEDIA_TYPES.join(", ")}` };
  }

  // Validate file size
  const maxSize = MAX_FILE_SIZES[mediaType];
  if (maxSize && fileSize > maxSize) {
    return { ok: false, error: `File exceeds maximum size of ${formatBytes(maxSize)} for ${mediaType}` };
  }

  const now = new Date().toISOString();
  const mediaId = `media-${randomUUID()}`;

  // Scope mirrors privacy. A private upload is NEVER tagged "global" — that
  // was previously a latent leak waiting for any future code that read
  // `scope` to treat private media as world-visible.
  const resolvedScope = privacy === "public" ? "global" : "user";

  const mediaDTU = {
    id: mediaId,
    type: "media",
    origin: { kind: "imported", format: "media", recordedAt: now },
    title,
    description,
    author: authorId,
    tags,
    tier,
    scope: resolvedScope,
    createdAt: now,
    updatedAt: now,

    // Media-specific fields
    mediaType,
    mimeType: mimeType || "application/octet-stream",
    duration: duration || null,
    resolution: resolution || null,
    codec: codec || null,
    bitrate: bitrate || null,
    fileSize,
    originalFilename,
    privacy,
    previewStart: Math.max(0, Number(previewStart) || 0),
    previewDuration: Math.max(0, Number(previewDuration) || 0),
    tiers: Array.isArray(tiers) ? tiers : [],
    licensedUserIds: Array.isArray(licensedUserIds) ? licensedUserIds : [],
    // Pricing and preview survive a restart with the rest of the row.
    // Absent values stay null; they do not change who can read the media.
    priceCc: finiteOrNull(params.priceCc ?? params.price),
    currency: params.currency ? String(params.currency) : null,
    previewUrl: params.previewUrl ? String(params.previewUrl) : null,
    previewStartMs: finiteOrNull(params.previewStartMs),
    previewSeconds: finiteOrNull(params.previewSeconds),

    // Thumbnail
    thumbnail: params.thumbnail || null,

    // HLS streaming
    hlsManifest: null,
    hlsSegments: [],

    // Transcode
    // A GLB is already the bytes the viewer loads. There is no transcode step.
    transcodeStatus: mediaType === "image" || mediaType === "document" || mediaType === "model" ? "ready" : "pending",
    transcodeVariants: [],

    // Storage reference. `artifactRef` is the content-addressed sha256
    // pointer into artifact-store; populated by the route handler when a
    // base64 body is supplied. Without it the entry is metadata-only and
    // the streaming endpoints will return 404 for the bytes.
    storageRef: {
      tier: "hot",
      path: `media/${mediaType}/${mediaId}`,
      size: fileSize,
      artifactRef: params.artifactRef || null,
    },

    // Engagement
    engagement: {
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
    },

    // Stream-specific (only for live streams)
    stream: mediaType === "stream" ? {
      isLive: false,
      viewerCount: 0,
      startedAt: null,
      endedAt: null,
    } : null,

    // Waveform data (audio). The server does not decode compressed audio
    // (mp3/webm/ogg/flac — see MEDIA_MIME_MAP), so it cannot compute real
    // peaks from the uploaded bytes. `null` is the honest value here; see
    // `generateWaveform`'s doc comment for what would be required to make
    // this real server-side, and the client-side real extraction path
    // (Web Audio `decodeAudioData` + peak reduction) that fills this gap
    // at upload/record time instead.
    waveform: mediaType === "audio" ? generateWaveform() : null,
  };

  // The uploader owns the DTU-index copy. Without ownerId the boot
  // ownership pass (lib/dtu-ownership.js) treated every upload as ownerless
  // system content and stamped it ownerId "system" / visibility "internal".
  ensureMediaOwner(mediaDTU);

  // Store in media state
  media.mediaDTUs.set(mediaId, mediaDTU);
  media.views.set(mediaId, new Set());
  media.likes.set(mediaId, new Set());
  media.comments.set(mediaId, []);

  // Also store as a DTU in the main DTU store if available
  if (STATE.dtus) {
    STATE.dtus.set(mediaId, mediaDTU);
  }

  // Update storage stats
  media.storageStats.totalSize += fileSize;
  media.storageStats.hotTierSize += fileSize;
  media.metrics.totalUploads++;

  rememberMedia(STATE, mediaDTU);
  return { ok: true, mediaDTU };
}

function finiteOrNull(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function rememberMedia(STATE, dtu) {
  try {
    const db = mediaDatabase(STATE);
    if (db) persistMediaIndex(db, dtu);
  } catch {
    // The in-memory row is already the live object. A database miss must
    // not fail the upload; the persistence test reads the table back.
  }
}

function recallMedia(STATE, mediaId) {
  const db = mediaDatabase(STATE);
  if (!db) return null;
  let dtu;
  try {
    dtu = loadMediaIndex(db, mediaId);
  } catch {
    return null;
  }
  if (!dtu) return null;
  ensureMediaOwner(dtu);
  const media = getMediaState(STATE);
  media.mediaDTUs.set(dtu.id, dtu);
  if (!media.views.has(dtu.id)) media.views.set(dtu.id, new Set());
  if (!media.likes.has(dtu.id)) media.likes.set(dtu.id, new Set());
  if (!media.comments.has(dtu.id)) media.comments.set(dtu.id, []);
  if (STATE.dtus) STATE.dtus.set(dtu.id, dtu);
  return dtu;
}

/**
 * Fill the in-memory map from SQLite. Boot calls this after migrations.
 * A later get still loads one row on a cache miss if this did not run.
 */
export function hydrateMediaIndex(STATE) {
  const db = mediaDatabase(STATE);
  if (!db) return { ok: true, loaded: 0 };
  let rows;
  try {
    rows = loadAllMediaIndex(db);
  } catch {
    return { ok: false, loaded: 0 };
  }
  // Media the cold-age archive already moved out of dtu_store stays out of
  // it. Boot runs this BEFORE the DTU store attaches, so re-adding them made
  // migrateMemoryToSQLite re-insert the same rows every boot, the ownership
  // pass re-stamp them, and dtu_archive_boot_sweep archive them again
  // (35 rows each restart). The media map still holds them, so streaming and
  // the media routes are unchanged.
  let archived = null;
  try { archived = db.prepare("SELECT 1 FROM dtu_store_archive WHERE id = ?"); } catch { archived = null; }
  const media = getMediaState(STATE);
  let loaded = 0;
  let skippedArchived = 0;
  for (const dtu of rows) {
    if (!dtu?.id || media.mediaDTUs.has(dtu.id)) continue;
    ensureMediaOwner(dtu);
    media.mediaDTUs.set(dtu.id, dtu);
    if (!media.views.has(dtu.id)) media.views.set(dtu.id, new Set());
    if (!media.likes.has(dtu.id)) media.likes.set(dtu.id, new Set());
    if (!media.comments.has(dtu.id)) media.comments.set(dtu.id, []);
    if (STATE.dtus && !STATE.dtus.has(dtu.id)) {
      let isArchived = false;
      try { isArchived = !!(archived && archived.get(dtu.id)); } catch { isArchived = false; }
      if (isArchived) skippedArchived++;
      else STATE.dtus.set(dtu.id, dtu);
    }
    loaded++;
  }
  return { ok: true, loaded, skippedArchived };
}

/**
 * Media rows carry the uploader as `author`. Give the DTU-index copy the
 * matching ownerId (and a closed visibility when none was set) so ownership
 * normalization does not take it for ownerless system content. Visibility is
 * only ever closed here, never opened: media access is decided by `privacy`
 * in the media routes, which do not read `visibility`, and private or
 * user-scoped media stay owner-only (lib/dtu-read-access.js).
 */
export function ensureMediaOwner(dtu) {
  if (!dtu || typeof dtu !== "object") return dtu;
  const author = typeof dtu.author === "string" ? dtu.author : "";
  if (!author) return dtu;
  if (!dtu.ownerId || (dtu.ownerId === "system" && dtu.visibility === "internal")) {
    dtu.ownerId = author;
    if (!dtu.visibility || dtu.visibility === "internal") dtu.visibility = "private";
  }
  return dtu;
}

/**
 * Get a media DTU by ID.
 */
export function getMediaDTU(STATE, mediaId) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };

  // Update engagement counts
  dtu.engagement.views = (media.views.get(mediaId) || new Set()).size;
  dtu.engagement.likes = (media.likes.get(mediaId) || new Set()).size;
  dtu.engagement.comments = (media.comments.get(mediaId) || []).length;

  return { ok: true, mediaDTU: dtu };
}

/**
 * Store binary data for a media DTU.
 * @param {object} STATE
 * @param {string} mediaId
 * @param {Buffer} buffer - The raw file bytes
 */
export function storeMediaBlob(STATE, mediaId, buffer) {
  const media = getMediaState(STATE);
  if (!media.mediaDTUs.has(mediaId)) return { ok: false, error: "Media not found" };
  media.mediaBlobs.set(mediaId, buffer);
  // Update fileSize on the DTU
  const dtu = media.mediaDTUs.get(mediaId);
  if (dtu) {
    dtu.fileSize = buffer.length;
    if (dtu.storageRef) dtu.storageRef.size = buffer.length;
    dtu.transcodeStatus = "ready"; // mark as ready since we have the actual data
    dtu.updatedAt = new Date().toISOString();
    rememberMedia(STATE, dtu);
  }
  media.storageStats.totalSize += buffer.length;
  media.storageStats.hotTierSize += buffer.length;
  return { ok: true, size: buffer.length };
}

/**
 * Retrieve binary data for a media DTU.
 * @param {object} STATE
 * @param {string} mediaId
 * @returns {{ ok: boolean, buffer?: Buffer, mimeType?: string }}
 */
export function getMediaBlob(STATE, mediaId) {
  const media = getMediaState(STATE);
  const buffer = media.mediaBlobs.get(mediaId);
  if (!buffer) return { ok: false, error: "Media binary data not found" };
  const dtu = media.mediaDTUs.get(mediaId);
  return { ok: true, buffer, mimeType: dtu?.mimeType || "application/octet-stream", fileSize: buffer.length };
}

/**
 * Decide whether `viewerId` is allowed to see `mediaDTU`.
 *
 * Rules (must match getMediaFeed's privacy filter exactly so feed
 * visibility and direct-access checks can't diverge):
 *   • public           → anyone (including anonymous)
 *   • private          → author only, plus a live DTU grant (ACL hook)
 *   • followers-only   → author or users in the author's follower set
 *
 * Returned as a structured result so route handlers can surface a
 * reason in the error response.
 *
 * @param {object} STATE
 * @param {object} mediaDTU
 * @param {string|null} viewerId
 * @returns {{ allowed: boolean, reason?: string }}
 */
/**
 * ACL-1 (platform ACL surfacing): the media byte routes gate here, not
 * through the DTU read gate, so an owner's DTU grant must be consulted
 * here too or a grantee could read a private media DTU's record but
 * never its bytes — and Board §8's byte-route property (a revoked
 * account holding the stream URL loses access) could not hold. The DTU
 * ACL wiring (lib/dtu-acl.js) installs the hook; with no hook installed
 * this gate behaves exactly as before. Hook failures fail closed.
 */
let _mediaGrantHook = null;
export function setMediaGrantHook(fn) {
  _mediaGrantHook = typeof fn === "function" ? fn : null;
}

export function canAccessMediaDTU(STATE, mediaDTU, viewerId) {
  if (!mediaDTU) return { allowed: false, reason: "Media not found" };
  if (mediaDTU.reviewedRelease && mediaDTU.author !== viewerId) {
    const release = STATE.musicLens?.releases?.get(mediaDTU.reviewedRelease);
    const listed = release?.status === "published" && release.offerVersion && STATE.dtus?.get(release.dtuId)?.marketplace?.listed;
    const permitted = listed && mediaDTU.reviewedDigest === mediaDTU.storageRef?.artifactRef?.hash &&
      release.tracks.some(t => t.mediaId === mediaDTU.id) &&
      distribution(STATE.db, { manifest: release, version: release.offerVersion }).status === "allow";
    if (!permitted && !mayListen(STATE.db, mediaDTU, viewerId)) return { allowed: false, reason: "Media not found" };
  }

  const privacy = mediaDTU.privacy || "public";
  if (privacy === "public") return { allowed: true };

  if (!viewerId) return { allowed: false, reason: "Authentication required" };
  if (mediaDTU.author === viewerId) return { allowed: true };
  // A buyer keeps their copy even after the author takes it down, and a
  // guest the author invited to a screening may watch while it runs.
  if (Array.isArray(mediaDTU.licensedUserIds) && mediaDTU.licensedUserIds.includes(viewerId)) return { allowed: true };
  if (Array.isArray(mediaDTU.screeningUserIds) && mediaDTU.screeningUserIds.includes(viewerId)) return { allowed: true };

  if (_mediaGrantHook) {
    try {
      const level = _mediaGrantHook(mediaDTU.id, viewerId);
      if (level === "view" || level === "edit" || level === "owner") return { allowed: true };
    } catch { /* a failing grant lookup never opens media */ }
  }

  if (privacy === "followers-only") {
    const social = STATE._social;
    if (social && typeof social.follows?.get === "function") {
      const followSet = social.follows.get(viewerId) || new Set();
      if (followSet.has(mediaDTU.author)) return { allowed: true };
    }
    return { allowed: false, reason: "Followers-only content" };
  }

  // private (or anything else) → owner-only
  return { allowed: false, reason: "Private content" };
}

/**
 * Positive duration stored on a media DTU, in whole seconds.
 * 0 when the row is missing or the probe never landed.
 */
export function readMediaDurationSec(STATE, mediaId) {
  if (!STATE || !mediaId) return 0;
  const fromMedia = STATE._media?.mediaDTUs?.get?.(mediaId);
  const fromDtu = STATE.dtus?.get?.(mediaId);
  const n = Number(fromMedia?.duration ?? fromDtu?.duration);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.round(n));
}

/**
 * System write of privacy + matching scope. Podcast draft episodes call
 * this so an upload that landed as public stops being readable the moment
 * it is attached to an unpublished episode. Author check is the caller's
 * job — episode-add already requires the creator.
 */
export function setMediaPrivacy(STATE, mediaId, privacy) {
  if (!STATE || !mediaId) return { ok: false, error: "Media not found" };
  if (privacy !== "public" && privacy !== "private" && privacy !== "followers-only") {
    return { ok: false, error: "invalid privacy" };
  }
  // A row not yet in memory (e.g. after a restart) is recalled from SQLite,
  // and the new privacy is written back there, so a release that made its
  // media public stays public across restarts.
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  const privacyChanged = dtu.privacy !== privacy;
  dtu.privacy = privacy;
  dtu.scope = privacy === "public" ? "global" : "user";
  dtu.updatedAt = new Date().toISOString();
  if (STATE.dtus?.set) STATE.dtus.set(mediaId, dtu);
  rememberMedia(STATE, dtu);
  if (privacyChanged) void purgePreviewCache(mediaId).catch(() => {});
  return { ok: true, mediaDTU: dtu };
}

/**
 * Media referenced by a draft or scheduled podcast episode stays private
 * until that episode is published, even if the upload's own privacy flag
 * is still "public". The episode creator and the media author can read it.
 */
function draftMediaHiddenFromViewer(STATE, mediaDTU, viewerId) {
  const episodes = STATE?.podcastLens?.episodes;
  if (!mediaDTU || !episodes || typeof episodes.values !== "function") return false;
  for (const list of episodes.values()) {
    if (!Array.isArray(list)) continue;
    for (const ep of list) {
      if (!ep || ep.mediaId !== mediaDTU.id) continue;
      if (ep.status !== "draft" && ep.status !== "scheduled") continue;
      if (viewerId && (viewerId === ep.createdBy || viewerId === mediaDTU.author)) continue;
      return true;
    }
  }
  return false;
}

/**
 * Get a media DTU AND enforce viewer access in one call. Preferred
 * entry point for route handlers — returns 404 / 403 shaped results
 * so the caller can't accidentally forget the access check.
 *
 * Draft and scheduled podcast audio is hidden from everyone except the
 * episode creator and the media author until the episode is published.
 *
 * @param {object} STATE
 * @param {string} mediaId
 * @param {string|null} viewerId
 * @returns {{ ok: boolean, mediaDTU?: object, status?: number, error?: string }}
 */
/**
 * May a share link's token open this media? A maker who shares a piece of
 * work (an animation with its soundtrack, say) puts that link's token on the
 * media it needs; whoever holds the link may stream exactly those files, and
 * revoking the link takes the token off again.
 */
const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,80}$/;
export function mediaShareTokenOk(mediaDTU, token) {
  if (!mediaDTU || typeof token !== "string" || !SHARE_TOKEN_RE.test(token)) return false;
  return Array.isArray(mediaDTU.shareTokens) && mediaDTU.shareTokens.includes(token);
}
export function setMediaShareToken(STATE, mediaId, token, allowed) {
  if (!mediaId || typeof token !== "string" || !SHARE_TOKEN_RE.test(token)) return { ok: false, error: "mediaId and a share token are required" };
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  const list = Array.isArray(dtu.shareTokens) ? dtu.shareTokens : [];
  dtu.shareTokens = allowed ? (list.includes(token) ? list : [...list, token].slice(-20)) : list.filter((t) => t !== token);
  rememberMedia(STATE, dtu);
  return { ok: true };
}

export function getMediaDTUForViewer(STATE, mediaId, viewerId, opts = {}) {
  const result = getMediaDTU(STATE, mediaId);
  if (!result.ok) return { ok: false, status: 404, error: "Media not found" };
  if (!result.mediaDTU.reviewedRelease && opts.shareToken && mediaShareTokenOk(result.mediaDTU, opts.shareToken)) {
    return { ok: true, mediaDTU: result.mediaDTU, viaShare: true };
  }

  if (draftMediaHiddenFromViewer(STATE, result.mediaDTU, viewerId)) {
    const status = !viewerId ? 401 : 404;
    return { ok: false, status, error: "Private content" };
  }

  const access = canAccessMediaDTU(STATE, result.mediaDTU, viewerId);
  if (!access.allowed) {
    // Return 404 for unauthenticated/unauthorized users so we don't
    // leak the existence of private content via a 403.
    const status = !viewerId ? 401 : 404;
    return { ok: false, status, error: access.reason || "Not found" };
  }

  return { ok: true, mediaDTU: result.mediaDTU };
}

/**
 * Get binary data for a media DTU with viewer access enforcement.
 *
 * @param {object} STATE
 * @param {string} mediaId
 * @param {string|null} viewerId
 * @returns {{ ok: boolean, buffer?: Buffer, mimeType?: string, status?: number, error?: string }}
 */
export function getMediaBlobForViewer(STATE, mediaId, viewerId) {
  const gated = getMediaDTUForViewer(STATE, mediaId, viewerId);
  if (!gated.ok) return gated;
  const blob = getMediaBlob(STATE, mediaId);
  if (!blob.ok) return { ok: false, status: 404, error: blob.error };
  return blob;
}

/**
 * Update a media DTU.
 */
export function updateMediaDTU(STATE, mediaId, authorId, updates) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  if (dtu.author !== authorId) return { ok: false, error: "Not authorized to update this media" };
  if ((dtu.reviewedRelease && updates.privacy !== undefined) ||
      (musicPilot() && dtu.mediaType === "audio" && updates.privacy && updates.privacy !== "private")) {
    return { ok: false, error: "Manage distribution through the Music release." };
  }

  const allowed = ["title", "description", "tags", "privacy", "tier", "thumbnail", "priceCc", "currency", "previewUrl", "previewStartMs", "previewSeconds"];
  const cacheRelevantChanged = ["privacy", "tier", "priceCc", "previewUrl", "previewStartMs", "previewSeconds"]
    .some((key) => updates[key] !== undefined && updates[key] !== dtu[key]);
  for (const key of allowed) {
    if (updates[key] !== undefined) {
      dtu[key] = updates[key];
    }
  }
  // Keep scope in lock-step with privacy so it can't drift back to "global"
  // when a user toggles an upload private.
  if (updates.privacy !== undefined) {
    dtu.scope = dtu.privacy === "public" ? "global" : "user";
  }
  dtu.updatedAt = new Date().toISOString();

  // Update in main DTU store
  if (STATE.dtus) {
    STATE.dtus.set(mediaId, dtu);
  }

  rememberMedia(STATE, dtu);
  if (cacheRelevantChanged) void purgePreviewCache(mediaId).catch(() => {});
  return { ok: true, mediaDTU: dtu };
}

/**
 * Delete a media DTU.
 */
export function deleteMediaDTU(STATE, mediaId, authorId) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  if (dtu.author !== authorId) return { ok: false, error: "Not authorized to delete this media" };
  if (dtu.reviewedRelease && STATE.db.prepare("SELECT 1 FROM dtu_music_grants WHERE media_id=? LIMIT 1").get(mediaId)) {
    return { ok: false, error: "This recording has listening receipts. Withdraw the release instead of deleting the recording." };
  }

  // Clean up storage stats
  const size = dtu.storageRef?.size || 0;
  const storageTier = dtu.storageRef?.tier || "hot";
  media.storageStats.totalSize -= size;
  if (storageTier === "hot") media.storageStats.hotTierSize -= size;
  else if (storageTier === "warm") media.storageStats.warmTierSize -= size;
  else if (storageTier === "cold") media.storageStats.coldTierSize -= size;

  // Remove from all maps
  media.mediaDTUs.delete(mediaId);
  media.views.delete(mediaId);
  media.likes.delete(mediaId);
  media.comments.delete(mediaId);

  // Remove from main DTU store
  if (STATE.dtus) {
    STATE.dtus.delete(mediaId);
  }

  try {
    const db = mediaDatabase(STATE);
    if (db) deleteMediaIndex(db, mediaId);
  } catch { /* in-memory delete already happened */ }

  void purgePreviewCache(mediaId).catch(() => {});
  return { ok: true, mediaId };
}

// ── Engagement ────────────────────────────────────────────────────────────

/**
 * Record a view on a media DTU.
 */
export function recordView(STATE, mediaId, userId) {
  const media = getMediaState(STATE);
  if (!media.mediaDTUs.has(mediaId)) return { ok: false, error: "Media not found" };

  const viewSet = media.views.get(mediaId);
  const isNew = !viewSet.has(userId);
  viewSet.add(userId);

  if (isNew) {
    media.metrics.totalViews++;
    const dtu = media.mediaDTUs.get(mediaId);
    if (dtu) dtu.engagement.views = viewSet.size;
  }

  return { ok: true, mediaId, views: viewSet.size, isNew };
}

/**
 * Toggle like on a media DTU.
 */
export function toggleLike(STATE, mediaId, userId) {
  const media = getMediaState(STATE);
  if (!media.mediaDTUs.has(mediaId)) return { ok: false, error: "Media not found" };

  const likeSet = media.likes.get(mediaId);
  const wasLiked = likeSet.has(userId);

  if (wasLiked) {
    likeSet.delete(userId);
    media.metrics.totalLikes = Math.max(0, media.metrics.totalLikes - 1);
  } else {
    likeSet.add(userId);
    media.metrics.totalLikes++;
  }

  const dtu = media.mediaDTUs.get(mediaId);
  if (dtu) dtu.engagement.likes = likeSet.size;

  return { ok: true, mediaId, liked: !wasLiked, likes: likeSet.size };
}

/**
 * Add a comment to a media DTU.
 */
export function addComment(STATE, mediaId, userId, text) {
  const media = getMediaState(STATE);
  if (!media.mediaDTUs.has(mediaId)) return { ok: false, error: "Media not found" };
  if (!text || !text.trim()) return { ok: false, error: "Comment text is required" };

  const comment = {
    id: `comment-${randomUUID()}`,
    mediaId,
    userId,
    text: text.trim(),
    createdAt: new Date().toISOString(),
    likes: 0,
  };

  media.comments.get(mediaId).push(comment);
  media.metrics.totalComments++;

  const dtu = media.mediaDTUs.get(mediaId);
  if (dtu) dtu.engagement.comments = media.comments.get(mediaId).length;

  return { ok: true, comment };
}

/**
 * Get comments for a media DTU.
 */
export function getComments(STATE, mediaId, options = {}) {
  const media = getMediaState(STATE);
  if (!media.mediaDTUs.has(mediaId)) return { ok: false, error: "Media not found" };

  const comments = media.comments.get(mediaId) || [];
  const limit = options.limit || 50;
  const offset = options.offset || 0;

  // Sort by newest first
  const sorted = [...comments].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  return {
    ok: true,
    comments: sorted.slice(offset, offset + limit),
    total: comments.length,
  };
}

// ── Transcode Pipeline ────────────────────────────────────────────────────

/**
 * Initiate a transcode job for a media DTU.
 * In production this would dispatch to ffmpeg workers;
 * here we simulate the pipeline with status tracking.
 */
export function initiateTranscode(STATE, mediaId, targetQuality) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };

  if (dtu.mediaType !== "audio" && dtu.mediaType !== "video") {
    return { ok: false, error: "Transcode only supported for audio and video" };
  }

  const presets = QUALITY_PRESETS[dtu.mediaType];
  if (!presets || !presets[targetQuality]) {
    return { ok: false, error: `Invalid quality preset: ${targetQuality}. Available: ${Object.keys(presets).join(", ")}` };
  }

  const preset = presets[targetQuality];
  const jobId = `transcode-${randomUUID()}`;

  const job = {
    jobId,
    mediaId,
    targetQuality,
    preset,
    status: "processing",
    progress: 0,
    createdAt: new Date().toISOString(),
    completedAt: null,
    error: null,
  };

  media.transcodeJobs.set(jobId, job);
  dtu.transcodeStatus = "processing";
  media.metrics.totalTranscodes++;

  // Simulate transcode completion (in production this would be async worker)
  simulateTranscodeProgress(media, dtu, job);

  return { ok: true, job };
}

/**
 * Simulate transcode progress updates.
 * In production, this would be replaced by actual ffmpeg worker callbacks.
 */
function simulateTranscodeProgress(media, dtu, job) {
  const steps = [25, 50, 75, 100];
  let stepIdx = 0;

  const interval = setInterval(() => {
    if (stepIdx >= steps.length) {
      clearInterval(interval);
      return;
    }

    job.progress = steps[stepIdx];
    if (steps[stepIdx] === 100) {
      job.status = "ready";
      job.completedAt = new Date().toISOString();

      // Add transcode variant to the DTU
      const variant = {
        quality: job.targetQuality,
        ...job.preset,
        jobId: job.jobId,
        ready: true,
        path: `${dtu.storageRef.path}/${job.targetQuality}`,
      };
      dtu.transcodeVariants.push(variant);

      // Generate HLS manifest reference
      if (dtu.mediaType === "video") {
        dtu.hlsManifest = `/api/media/${dtu.id}/manifest.m3u8`;
        dtu.hlsSegments.push({
          quality: job.targetQuality,
          segmentCount: Math.ceil((dtu.duration || 60) / 10),
          segmentDuration: 10,
        });
      }

      // If all expected transcodes are done, mark as ready
      dtu.transcodeStatus = "ready";
    }

    stepIdx++;
  }, 500);
}

/**
 * Get transcode job status.
 */
export function getTranscodeStatus(STATE, jobId) {
  const media = getMediaState(STATE);
  const job = media.transcodeJobs.get(jobId);
  if (!job) return { ok: false, error: "Transcode job not found" };
  return { ok: true, job };
}

// ── Thumbnail Generation ──────────────────────────────────────────────────

/**
 * Resolve a media DTU's thumbnail from what actually exists.
 *
 * Thumbnails are produced by artifact-store when the media bytes are
 * stored (the original file for images, an ffmpeg poster frame for
 * video, a waveform/preview file where one is honestly derivable) and
 * recorded on the artifact descriptor. This function's job is only to
 * adopt that real path onto the DTU. A DTU whose bytes never landed —
 * or whose type yielded no derivative — has no thumbnail, and this
 * returns a named failure instead of inventing a path to a file that
 * was never written.
 */
export function generateThumbnail(STATE, mediaId) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };

  const realThumbnail = dtu.storageRef?.artifactRef?.thumbnail || null;
  if (!realThumbnail) return { ok: false, error: "no_thumbnail_available" };

  dtu.thumbnail = realThumbnail;
  dtu.updatedAt = new Date().toISOString();
  rememberMedia(STATE, dtu);

  return { ok: true, mediaId, thumbnail: realThumbnail };
}

// ── HLS Manifest ──────────────────────────────────────────────────────────

/**
 * Generate an HLS manifest for a video media DTU.
 * Returns a valid M3U8 playlist referencing available quality variants.
 */
export function generateHLSManifest(STATE, mediaId) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  if (dtu.mediaType !== "video" && dtu.mediaType !== "stream") {
    return { ok: false, error: "HLS manifest only available for video and stream types" };
  }

  const variants = dtu.transcodeVariants.filter(v => v.ready);
  if (variants.length === 0 && dtu.transcodeStatus !== "ready") {
    return { ok: false, error: "No transcoded variants available yet" };
  }

  // Build master playlist
  let manifest = "#EXTM3U\n#EXT-X-VERSION:3\n";

  if (variants.length === 0) {
    // Provide a single-quality fallback
    const dur = dtu.duration || 60;
    const segCount = Math.ceil(dur / 10);
    manifest += `#EXT-X-STREAM-INF:BANDWIDTH=${dtu.bitrate || 3000000},RESOLUTION=${dtu.resolution?.width || 1920}x${dtu.resolution?.height || 1080}\n`;
    manifest += `/api/media/${mediaId}/stream?quality=original\n`;
  } else {
    for (const variant of variants) {
      const bw = variant.bitrate || 3000000;
      const res = variant.width && variant.height ? `,RESOLUTION=${variant.width}x${variant.height}` : "";
      manifest += `#EXT-X-STREAM-INF:BANDWIDTH=${bw}${res}\n`;
      manifest += `/api/media/${mediaId}/stream?quality=${variant.quality}\n`;
    }
  }

  return { ok: true, manifest, contentType: "application/vnd.apple.mpegurl" };
}

// ── Storage Tier Management ───────────────────────────────────────────────

/**
 * Move a media DTU to a different storage tier.
 * Hot = fast access (SSD), Warm = standard (HDD), Cold = archive (object store).
 */
export function moveStorageTier(STATE, mediaId, targetTier) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  if (!STORAGE_TIERS.includes(targetTier)) {
    return { ok: false, error: `Invalid tier. Must be one of: ${STORAGE_TIERS.join(", ")}` };
  }

  const currentTier = dtu.storageRef.tier;
  if (currentTier === targetTier) return { ok: true, mediaId, tier: targetTier, changed: false };

  const size = dtu.storageRef.size;

  // Update tier size stats
  if (currentTier === "hot") media.storageStats.hotTierSize -= size;
  else if (currentTier === "warm") media.storageStats.warmTierSize -= size;
  else if (currentTier === "cold") media.storageStats.coldTierSize -= size;

  if (targetTier === "hot") media.storageStats.hotTierSize += size;
  else if (targetTier === "warm") media.storageStats.warmTierSize += size;
  else if (targetTier === "cold") media.storageStats.coldTierSize += size;

  dtu.storageRef.tier = targetTier;
  dtu.storageRef.path = `media/${targetTier}/${dtu.mediaType}/${mediaId}`;
  dtu.updatedAt = new Date().toISOString();
  rememberMedia(STATE, dtu);

  return { ok: true, mediaId, tier: targetTier, changed: true };
}

// ── Feed & Discovery ──────────────────────────────────────────────────────

/**
 * Get a media feed — supports for-you, following, and trending modes.
 */
export function getMediaFeed(STATE, userId, options = {}) {
  const media = getMediaState(STATE);
  const tab = options.tab || "for-you";
  const limit = options.limit || 20;
  const offset = options.offset || 0;
  const mediaType = options.mediaType;

  let items = Array.from(media.mediaDTUs.values());

  // Filter by privacy
  items = items.filter(dtu => {
    if (dtu.privacy === "public") return canAccessMediaDTU(STATE, dtu, null).allowed;
    if (dtu.privacy === "private" && dtu.author === userId) return true;
    if (dtu.privacy === "followers-only") {
      // Check if user follows the author
      const social = STATE._social;
      if (!social) return dtu.author === userId;
      const followSet = social.follows.get(userId) || new Set();
      return followSet.has(dtu.author) || dtu.author === userId;
    }
    return false;
  });

  // Filter by media type
  if (mediaType) {
    items = items.filter(dtu => dtu.mediaType === mediaType);
  }

  // Tab-specific filtering and sorting
  if (tab === "following") {
    const social = STATE._social;
    if (social) {
      const followSet = social.follows.get(userId) || new Set();
      items = items.filter(dtu => followSet.has(dtu.author));
    } else {
      items = [];
    }
    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } else if (tab === "trending") {
    // Score by engagement + recency
    const now = Date.now();
    items.sort((a, b) => {
      const scoreA = computeEngagementScore(a, now);
      const scoreB = computeEngagementScore(b, now);
      return scoreB - scoreA;
    });
  } else {
    // "for-you" — mix of recent + engaging content
    const now = Date.now();
    items.sort((a, b) => {
      const recencyA = 1 / (1 + (now - new Date(a.createdAt).getTime()) / 86400000);
      const recencyB = 1 / (1 + (now - new Date(b.createdAt).getTime()) / 86400000);
      const engA = computeEngagementScore(a, now);
      const engB = computeEngagementScore(b, now);
      return (engB * 0.6 + recencyB * 0.4) - (engA * 0.6 + recencyA * 0.4);
    });
  }

  const feedItems = items.slice(offset, offset + limit).map(dtu => ({
    id: dtu.id,
    title: dtu.title,
    description: dtu.description,
    mediaType: dtu.mediaType,
    thumbnail: dtu.thumbnail,
    duration: dtu.duration,
    resolution: dtu.resolution,
    author: dtu.author,
    authorName: getAuthorName(STATE, dtu.author),
    engagement: { ...dtu.engagement },
    createdAt: dtu.createdAt,
    privacy: dtu.privacy,
    tags: dtu.tags,
    transcodeStatus: dtu.transcodeStatus,
    liked: (media.likes.get(dtu.id) || new Set()).has(userId),
    waveform: dtu.waveform,
    stream: dtu.stream,
  }));

  return {
    ok: true,
    feed: feedItems,
    total: items.length,
    tab,
  };
}

/**
 * List all media by a specific author.
 */
export function getMediaByAuthor(STATE, authorId, options = {}) {
  const media = getMediaState(STATE);
  const limit = options.limit || 20;
  const offset = options.offset || 0;

  let items = Array.from(media.mediaDTUs.values())
    .filter(dtu => dtu.author === authorId);

  // If not the owner, filter out private content
  if (options.viewerId !== authorId) {
    items = items.filter(dtu => dtu.privacy !== "private" &&
      canAccessMediaDTU(STATE, dtu, dtu.reviewedRelease ? null : options.viewerId).allowed);
  }

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    ok: true,
    media: items.slice(offset, offset + limit),
    total: items.length,
  };
}

// ── Media Metrics ─────────────────────────────────────────────────────────

/**
 * Get media system metrics.
 */
export function getMediaMetrics(STATE) {
  const media = getMediaState(STATE);
  return {
    ok: true,
    ...media.metrics,
    storage: { ...media.storageStats },
    totalMedia: media.mediaDTUs.size,
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Compute an engagement score for ranking.
 */
function computeEngagementScore(dtu, now) {
  const views = dtu.engagement?.views || 0;
  const likes = dtu.engagement?.likes || 0;
  const comments = dtu.engagement?.comments || 0;
  const ageDays = (now - new Date(dtu.createdAt).getTime()) / 86400000;
  const recencyDecay = Math.max(0, 1 - ageDays * 0.03);

  return (likes * 3 + comments * 5 + views * 0.5) * recencyDecay;
}

/**
 * Get author display name from social profiles.
 */
/**
 * Public, signed-out-safe catalog of media (the Music / Market lenses' visitor browse).
 *
 * Only `privacy === "public"` items that are not an unpublished podcast draft appear;
 * private, followers-only and scheduled items never do. Every field is whitelisted: no
 * author user id, no licence holders, no storage paths, no tier prices, no per-viewer
 * flags. `authorName` is a profile display name only, never a raw user id.
 */
export const PUBLIC_PREVIEW_SECONDS = 30;
export function getPublicMediaCatalog(STATE, options = {}) {
  const media = getMediaState(STATE);
  const tab = options.tab === "trending" ? "trending" : "latest";
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 20));
  const offset = Math.max(0, Number(options.offset) || 0);
  const mediaType = ["audio", "video"].includes(options.mediaType) ? options.mediaType : null;
  const q = options.q ? String(options.q).toLowerCase().trim().slice(0, 80) : "";

  let items = Array.from(media.mediaDTUs.values()).filter((dtu) =>
    (dtu.privacy || "public") === "public"
    && canAccessMediaDTU(STATE, dtu, null).allowed
    && !draftMediaHiddenFromViewer(STATE, dtu, null)
    && (!mediaType ? ["audio", "video"].includes(dtu.mediaType) : dtu.mediaType === mediaType));
  if (q) {
    items = items.filter((d) => `${d.title || ""} ${d.description || ""} ${(d.tags || []).join(" ")}`.toLowerCase().includes(q));
  }
  const now = Date.now();
  if (tab === "trending") items.sort((a, b) => computeEngagementScore(b, now) - computeEngagementScore(a, now));
  else items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const social = STATE._social;
  const displayName = (id) => {
    const p = social?.profiles?.get?.(id);
    const name = typeof p?.displayName === "string" ? p.displayName.trim() : "";
    // A display name that looks like an email address is contact data, not a byline: never show it.
    return name && !name.includes("@") ? name.slice(0, 80) : null;
  };
  const page = items.slice(offset, offset + limit).map((d) => ({
    id: d.id,
    title: String(d.title || "").slice(0, 200),
    description: String(d.description || "").slice(0, 400),
    mediaType: d.mediaType,
    mimeType: d.mimeType || null,
    duration: Number(d.duration) > 0 ? Number(d.duration) : null,
    tags: Array.isArray(d.tags) ? d.tags.slice(0, 12).map((t) => String(t).slice(0, 40)) : [],
    createdAt: d.createdAt,
    authorName: displayName(d.author),
    views: d.engagement?.views || 0,
    likes: d.engagement?.likes || 0,
    // Signed-out catalog: point the player at the preview-only URL,
    // the one shared-cacheable media route.
    streamUrl: `/api/media/${d.id}/preview`,
    previewSeconds: PUBLIC_PREVIEW_SECONDS,
  }));
  return { ok: true, items: page, total: items.length, limit, offset, previewSeconds: PUBLIC_PREVIEW_SECONDS };
}

function getAuthorName(STATE, authorId) {
  const social = STATE._social;
  if (social && social.profiles.has(authorId)) {
    return social.profiles.get(authorId).displayName;
  }
  return authorId;
}

/**
 * Waveform peaks for audio visualization — honest, not fabricated.
 *
 * This used to synthesize a `Math.sin(...) + Math.random()` curve with no
 * relationship to the uploaded audio and stamp it onto every audio media
 * DTU as if it were measured data (CLAUDE.md §"honest by construction" — a
 * decorative sensor-style readout presented as measured data is exactly the
 * violation that rule forbids).
 *
 * The server genuinely cannot compute real peaks here: `createMediaDTU` is
 * called at metadata-creation time, often before (or without) the actual
 * compressed audio bytes (mp3/webm/ogg/flac — see MEDIA_MIME_MAP) being
 * available, and Node has no built-in audio codec to decode them into PCM
 * samples even when the bytes are present. Doing this for real server-side
 * would require adding a real audio-decoding dependency (e.g. an ffmpeg
 * shell-out or a WASM decoder) — deliberately NOT added here per the "don't
 * fake it, and don't silently add unreviewed capability either" rule; this
 * is a documented, deferred gap, not a bug to route around with more
 * fabrication.
 *
 * The honest fix lives on the client: the browser already has the real
 * decoded audio in hand at record/upload time (a `Blob`/`File`), so
 * `Web Audio`'s `decodeAudioData` + a peak-reduction pass (see
 * `concord-frontend/lib/daw/engine.ts#generateWaveformPeaks`, and the
 * upload-time callers in the daily/voice/feed lenses) computes REAL peaks
 * from the REAL samples and can persist/display those instead. Until a
 * caller supplies real client-computed peaks through a dedicated field,
 * this returns `null` — consumers must render an honest empty/placeholder
 * state, never another fake curve.
 *
 * @returns {null}
 */
function generateWaveform() {
  return null;
}

/**
 * Format bytes for display.
 */
function formatBytes(bytes) {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

/**
 * Detect media type from MIME type.
 */
export function detectMediaType(mimeType) {
  for (const [type, mimes] of Object.entries(MEDIA_MIME_MAP)) {
    if (mimes.includes(mimeType)) return type;
  }
  // Fallback by prefix
  if (mimeType.startsWith("audio/")) return "audio";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("image/")) return "image";
  return "document";
}

/**
 * Music releases (server/domains/music.js release-publish): set a track's sale
 * terms on its media DTU. `streaming: "preview"` with a price puts the track
 * behind the existing stream paywall (lib/media-preview-window.js): everyone
 * but the artist and buyers hears `previewSec` seconds. `streaming: "full"`
 * streams free to everyone; buying still grants ownership and the download.
 * Persists through the media index like any other media update.
 */
export function setMediaSaleTerms(STATE, mediaId, authorId, { streaming = "full", price = 0, previewSec = 30, reviewedRelease } = {}) {
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  if (dtu.author !== authorId) return { ok: false, error: "Not authorized to update this media" };
  if (dtu.reviewedRelease && reviewedRelease !== dtu.reviewedRelease) {
    return { ok: false, error: "Track is bound to a reviewed release." };
  }
  if (reviewedRelease) {
    dtu.reviewedRelease = reviewedRelease;
    dtu.reviewedDigest = dtu.storageRef.artifactRef.hash;
  }
  const priced = Number(price) > 0;
  const gated = streaming === "preview" && priced;
  dtu.tiers = [
    { tier: "listen", enabled: true, price: 0, currency: "CC" },
    { tier: "commercial", enabled: gated, price: gated ? Number(price) : 0, currency: "CC" },
  ];
  dtu.previewStart = 0;
  // The caller validates its own floor (music/film 15 s, animation 3 s); this
  // never stretches a short preview past what the maker chose.
  // previewSec 0 means no preview at all: only buyers get any bytes.
  dtu.previewDuration = gated ? (Number(previewSec) === 0 ? 0 : Math.max(1, Math.min(90, Math.round(Number(previewSec) || 30)))) : 0;
  dtu.privacy = "public";
  dtu.scope = "global";
  dtu.updatedAt = new Date().toISOString();
  if (STATE.dtus) STATE.dtus.set(mediaId, dtu);
  rememberMedia(STATE, dtu);
  void purgePreviewCache(mediaId).catch(() => {});
  return { ok: true, mediaDTU: dtu };
}

/** A purchase entitles the buyer to the full stream of a track (read by viewerMayStreamFull). Idempotent; persisted. */
/** Let (or stop letting) a screening guest watch the author's private media. */
export function setMediaScreeningGuest(STATE, mediaId, userId, allowed) {
  if (!mediaId || !userId) return { ok: false, error: "mediaId and userId are required" };
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  const list = Array.isArray(dtu.screeningUserIds) ? dtu.screeningUserIds : [];
  dtu.screeningUserIds = allowed ? (list.includes(userId) ? list : [...list, userId]) : list.filter((u) => u !== userId);
  rememberMedia(STATE, dtu);
  return { ok: true };
}

export function grantMediaEntitlement(STATE, mediaId, userId) {
  if (!mediaId || !userId) return { ok: false, error: "mediaId and userId are required" };
  const media = getMediaState(STATE);
  const dtu = media.mediaDTUs.get(mediaId) || recallMedia(STATE, mediaId);
  if (!dtu) return { ok: false, error: "Media not found" };
  if (!Array.isArray(dtu.licensedUserIds)) dtu.licensedUserIds = [];
  if (!dtu.licensedUserIds.includes(userId)) dtu.licensedUserIds.push(userId);
  rememberMedia(STATE, dtu);
  return { ok: true };
}
