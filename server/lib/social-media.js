/**
 * Real media on Social posts (dossier step 3, B1).
 *
 * The browser uploads the file to /api/media/upload-raw as a private media
 * item, then posts `media: [{ id, alt }]`. The server checks each item is
 * the poster's own, keeps its kind, and serves the bytes only through
 * /api/social/post/:postId/media/:mediaId, which asks canViewPost first —
 * so the file is exactly as visible as the post.
 */
import { getMediaDTU } from "./media-dtu.js";
import { retrieveArtifact } from "./artifact-store.js";
import { sendRangedBuffer } from "./media-preview-window.js";
import { canViewPost, canonicalSocial } from "../emergent/social-layer.js";

export const MAX_IMAGES = 4;
const KINDS = new Set(["image", "audio", "video"]);

function kindOf(dtu) {
  const t = String(dtu?.mediaType || "").toLowerCase();
  if (KINDS.has(t)) return t;
  const m = String(dtu?.mimeType || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("video/")) return "video";
  return null;
}

export function resolveAttachments(STATE, userId, media) {
  if (media == null) return { attachments: [] };
  if (!Array.isArray(media)) return { error: "media must be a list" };
  if (media.length === 0) return { attachments: [] };
  const out = [];
  const seen = new Set();
  for (const item of media) {
    const id = String(item?.id || "");
    if (!id || seen.has(id)) return { error: "each attachment needs its own media id" };
    seen.add(id);
    const found = getMediaDTU(STATE, id);
    if (!found.ok) return { error: "attachment not found" };
    const dtu = found.mediaDTU;
    if (String(dtu.author || "") !== String(userId)) return { error: "you can only attach your own uploads" };
    const kind = kindOf(dtu);
    if (!kind) return { error: "only images, audio and video can be attached" };
    out.push({ kind, mediaId: id, alt: String(item?.alt || "").trim().slice(0, 500), mimeType: dtu.mimeType || "" });
  }
  const images = out.filter((m) => m.kind === "image").length;
  if (images > 0 && images !== out.length) return { error: "attach up to 4 images, or one video or audio file" };
  if (images > MAX_IMAGES) return { error: "attach up to 4 images" };
  if (images === 0 && out.length > 1) return { error: "attach one video or audio file" };
  return { attachments: out };
}

export function sendPostMedia(STATE, res, { postId, mediaId, viewerId, range }) {
  const post = canonicalSocial(STATE).posts.get(postId);
  const item = (post?.media || []).find((m) => m.mediaId === mediaId);
  if (!post || !item || !canViewPost(viewerId, post, STATE)) {
    return res.status(404).json({ ok: false, error: "Not found" });
  }
  const found = getMediaDTU(STATE, mediaId);
  const ref = found.ok ? found.mediaDTU.storageRef?.artifactRef : null;
  const buffer = ref?.diskPath ? retrieveArtifact(mediaId, ref) : null;
  if (!buffer || !Buffer.isBuffer(buffer)) return res.status(404).json({ ok: false, error: "Not found" });
  res.set("Vary", "Authorization, Cookie");
  return sendRangedBuffer(res, buffer, ref.type || found.mediaDTU.mimeType || "application/octet-stream", range, { privateCache: true });
}
