// server/emergent/art-cycle.js
//
// Concord makes a picture of its own, one a day at most. The brain takes
// something people can already read on Concord as its subject, an image model
// paints it, and it is kept only if it is a real, new, unwatermarked picture.
//
// When it may run: lib/autonomy/daily-job.js.

import sharp from "sharp";
import { infer } from "../lib/inference/index.js";
import { generatePollinationsImage } from "../lib/pollinations-image.js";
import { runDailyJob } from "../lib/autonomy/daily-job.js";
import { recordRun, lastRunAt, recentRuns } from "../lib/autonomy/runs.js";
import { RESIDENT, publicSources, parseJson, overlap, keepPiece } from "../lib/autonomy/creative.js";

const JOB = "art";
const SAME_IDEA = 0.7;   // share of words
const SAME_LOOK = 6;     // of 64 fingerprint bits
const COPIES = /\b(?:in the style of|styled? (?:like|after)|inspired by|by the artist)\b/i;

function prompt(sources, past) {
  return `You make original pictures for Concord. Choose one of these as your subject and imagine a picture that says something about it. No words or letters in the picture, no real people, no other artist's style.

${sources.map((s, i) => `${i + 1}. ${s.title}: ${s.summary}`).join("\n")}
${past.length ? `\nAlready made, so do something different:\n${past.map((p) => `- ${p.title}: ${p.prompt.slice(0, 140)}`).join("\n")}\n` : ""}
Answer with JSON only: {"subject":<number>,"title":"<short title>","prompt":"<what the picture shows: subject, setting, composition, light, color, medium; 30 to 90 words>"}`;
}

function readIdea(p, sources) {
  const title = String(p?.title || "").trim(), text = String(p?.prompt || "").trim(), source = sources[p?.subject - 1];
  if (!source || title.length < 3 || title.length > 100 || text.length < 60 || text.length > 900) return null;
  return COPIES.test(text) ? null : { title, prompt: text, source };
}

/** Is it a picture worth keeping? Returns its size and fingerprint, or why not. */
export async function checkPicture(buffer) {
  try {
    const img = sharp(buffer), { width, height } = await img.metadata();
    if (Math.min(width, height) < 512) return { ok: false, reason: "too_small" };
    const { channels, entropy } = await img.stats();
    if (Math.max(...channels.slice(0, 3).map((c) => c.stdev)) < 12 || entropy < 3) return { ok: false, reason: "blank" };
    // Which of each pair of neighbors is brighter: the same for a resized or recompressed copy.
    const px = await sharp(buffer).greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
    let look = "";
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) look += px[y * 9 + x] > px[y * 9 + x + 1] ? "1" : "0";
    return { ok: true, width, height, look };
  } catch { return { ok: false, reason: "not_a_picture" }; }
}
const apart = (a, b) => [...a].filter((bit, i) => bit !== b[i]).length;

async function tryOnce({ db, STATE, think, paint }) {
  const record = (status, reason, more = {}) => recordRun(db, { job: JOB, actorId: RESIDENT, status, reason, ...more });
  try {
    const sources = publicSources(db);
    if (!sources.length) return record("nothing_done", "nothing_to_start_from");
    const past = recentRuns(db, JOB, 200).map((r) => r.detail);
    const said = await think(prompt(sources, past.slice(0, 12)));
    if (said?.error || !said?.finalText) return record("nothing_done", said?.error || "empty_answer");
    const idea = readIdea(parseJson(said.finalText), sources);
    if (!idea) return record("nothing_done", "unusable_idea");
    const detail = { title: idea.title, prompt: idea.prompt, sourceId: idea.source.id };
    if (past.some((p) => overlap(p.prompt, idea.prompt) >= SAME_IDEA)) return record("not_kept", "idea_not_new", { detail });

    const seed = 1 + Math.floor(Math.random() * 2_000_000_000);
    const pic = await paint({ prompt: `${idea.prompt} No text, no lettering, no watermark.`, width: 1024, height: 1024, seed });
    if (!pic?.ok) return record("failed", pic?.reason || pic?.error || "no_picture", { detail });
    if (pic.watermark || !pic.imageB64) return record("not_kept", "only_a_watermarked_service_answered", { detail });
    const buffer = Buffer.from(pic.imageB64, "base64"), seen = await checkPicture(buffer);
    if (!seen.ok) return record("not_kept", seen.reason, { detail });
    if (past.some((p) => p.look && apart(p.look, seen.look) <= SAME_LOOK)) return record("not_kept", "looks_like_an_earlier_one", { detail });

    const mimeType = pic.mimeType || "image/png";
    const provenance = {
      madeBy: "Concord, by itself", prompt: idea.prompt, startedFrom: { id: idea.source.id, title: idea.source.title },
      ideaModel: said.modelUsed || null, imageProvider: pic.provider, imageModel: pic.model || null, seed: pic.seed ?? null,
    };
    const kept = await keepPiece({
      db, STATE, type: "artwork", mediaType: "image", title: idea.title,
      description: `Made by Concord, starting from “${idea.source.title}”.`,
      buffer, mimeType, filename: `picture.${mimeType.split("/")[1].replace("jpeg", "jpg")}`,
      tags: ["concord-original", "ai-made", "art"], width: seen.width, height: seen.height, provenance,
    });
    return { ...record("done", null, { outputId: kept.mediaId, detail: { ...detail, look: seen.look, ...kept } }), ...kept };
  } catch (err) {
    // Recorded too, so something that keeps breaking is tried once a day, not on every beat.
    return record("failed", String(err?.message || err).slice(0, 200));
  }
}

/** @param {{ db: object, triggered?: boolean }} opts  triggered: somebody asked for a run now. The rest are seams for tests. */
export async function runArt({
  db, triggered = false, STATE = globalThis._concordSTATE,
  think = (intent) => infer({ role: "subconscious", intent, callerId: "emergent:concord:art", maxSteps: 1 }, db),
  paint = generatePollinationsImage,
} = {}) {
  return runDailyJob({ name: JOB, triggered, lastTryAt: () => lastRunAt(db, JOB), work: () => tryOnce({ db, STATE, think, paint }) });
}
