// @env-config-ok: intentional external URL reference
// server/lib/workers-ai-image.js
//
// Images from Cloudflare Workers AI, for when the self-hosted gen server is
// not there. Uses CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN, the same
// settings as the text and vision adapter; without both it steps aside. The
// token is only ever a request header, and no provider text reaches a caller.

import sharp from "sharp";
import { fetchPublicUrl } from "./public-fetch.js";
import { scanTextForLeaks } from "./outbound-content-guard.js";
import { providerHttpError, providerExceptionError } from "./provider-error.js";

export const WORKERS_AI_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const MAX_PROMPT = 2048; // the model's own limit
const TIMEOUT_MS = 60_000;       // the guard's own 15 s is too short for a picture
const MAX_BYTES = 20 * 1024 * 1024;

export const workersAiImageReady = (env = process.env) => Boolean(env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN);

/** The model takes no size, so width and height come back as they really are. */
export async function generateViaWorkersAi({ prompt, seed, timeoutMs } = {}) {
  if (!workersAiImageReady()) return { ok: false, reason: "workers_ai_not_configured" };
  const clean = String(prompt || "").trim();
  if (!clean) return { ok: false, reason: "prompt_required" };
  if (clean.length > MAX_PROMPT) return { ok: false, reason: "prompt_too_long" };
  if (scanTextForLeaks(clean).blocked) return { ok: false, reason: "prompt_has_secret", error: "The prompt looks like it contains a password, key or card number, so it was not sent." };
  const s = Number.isInteger(Number(seed)) && Number(seed) > 0 ? Number(seed) : null;
  try {
    const res = await fetchPublicUrl(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(process.env.CLOUDFLARE_ACCOUNT_ID)}/ai/run/${WORKERS_AI_IMAGE_MODEL}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` },
      body: JSON.stringify({ prompt: clean, steps: 4, ...(s ? { seed: s } : {}) }),
      timeoutMs: Number(timeoutMs) > 0 ? Number(timeoutMs) : TIMEOUT_MS,
      maxBytes: MAX_BYTES,
    });
    if (!res.ok) return { ok: false, reason: providerHttpError("workers_ai", res.status) };
    const body = await res.json();
    const imageB64 = body?.result?.image ?? body?.image;
    if (typeof imageB64 !== "string" || !imageB64) return { ok: false, reason: "workers_ai_no_image" };
    const meta = await sharp(Buffer.from(imageB64, "base64")).metadata().catch(() => null);
    if (!["png", "jpeg", "webp"].includes(meta?.format)) return { ok: false, reason: "workers_ai_not_an_image" };
    const mimeType = `image/${meta.format}`;
    return {
      ok: true, provider: "workers_ai_flux", model: WORKERS_AI_IMAGE_MODEL, mimeType, imageB64,
      url: `data:${mimeType};base64,${imageB64}`,
      width: meta.width, height: meta.height, seed: s, reachable: true, watermark: false,
    };
  } catch (err) {
    return { ok: false, reason: providerExceptionError("workers_ai", err) };
  }
}
