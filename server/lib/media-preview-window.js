/**
 * Stream paywall for priced Create/Commercial media.
 *
 * Owners and license holders receive the full artifact. Everyone else, when
 * a create or commercial tier has a price, receives only the preview window
 * (previewStart + previewDuration, seconds). Range requests are applied to
 * that window, so a caller cannot address bytes past the preview.
 */

import { mayListen } from "./dtu-product.js";
import { probeAudioEvidence, ebmlProbe, opusPacketDurationSamples } from "./artifact-transcoder.js";

export function normalizeTiers(tiers) {
  if (!Array.isArray(tiers)) return [];
  const allowed = new Set(["listen", "create", "commercial"]);
  const out = [];
  for (const t of tiers.slice(0, 8)) {
    const tier = String(t?.tier || "").toLowerCase();
    if (!allowed.has(tier)) continue;
    out.push({
      tier,
      enabled: t?.enabled !== false,
      price: Math.max(0, Number(t?.price) || 0),
      currency: String(t?.currency || "USD").slice(0, 8),
    });
  }
  return out;
}

export function pricedCreateOrCommercial(mediaDTU) {
  return (mediaDTU?.tiers || []).some((t) =>
    (t.tier === "create" || t.tier === "commercial")
    && t.enabled !== false
    && Number(t.price) > 0
  );
}

function licenseSet(STATE, mediaId) {
  const media = STATE?._media;
  if (!media) return null;
  if (!media.licenses) media.licenses = new Map();
  return media.licenses.get(mediaId) || null;
}

/** Record that `userId` may stream the full artifact (a purchased license). */
export function grantMediaLicense(STATE, mediaId, userId) {
  if (!STATE || !mediaId || !userId) return { ok: false, error: "mediaId and userId are required" };
  if (!STATE._media) STATE._media = {};
  if (!STATE._media.licenses) STATE._media.licenses = new Map();
  let grants = STATE._media.licenses.get(mediaId);
  if (!grants) {
    grants = new Set();
    STATE._media.licenses.set(mediaId, grants);
  }
  grants.add(userId);
  return { ok: true };
}

export function viewerMayStreamFull(STATE, mediaDTU, viewerId) {
  if (!mediaDTU || !viewerId) return false;
  if (mediaDTU.author === viewerId) return true;
  if (mediaDTU.reviewedRelease && mayListen(STATE.db, mediaDTU, viewerId)) return true;
  const grants = licenseSet(STATE, mediaDTU.id);
  if (grants && grants.has(viewerId)) return true;
  if (Array.isArray(mediaDTU.licensedUserIds) && mediaDTU.licensedUserIds.includes(viewerId)) return true;
  try {
    const db = STATE?.db;
    if (db && typeof db.prepare === "function") {
      const row = db.prepare(
        "SELECT id FROM creative_usage_licenses WHERE artifact_id = ? AND licensee_id = ? AND status = 'active'"
      ).get(mediaDTU.id, viewerId);
      if (row) {
        // Warm the process-local set so the next check does not re-query.
        // The table row is the entitlement; this is the same grant.
        grantMediaLicense(STATE, mediaDTU.id, viewerId);
        return true;
      }
    }
  } catch {
    // Table is optional on minimal builds — absence is "no license", not a leak.
  }
  return false;
}

function readWavLayout(buffer) {
  if (!buffer || buffer.length < 44) return null;
  if (buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  if (buffer.toString("ascii", 8, 12) !== "WAVE") return null;
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    if (id === "fmt " && size >= 16 && dataStart + 16 <= buffer.length) {
      fmt = {
        audioFormat: buffer.readUInt16LE(dataStart),
        channels: buffer.readUInt16LE(dataStart + 2),
        sampleRate: buffer.readUInt32LE(dataStart + 4),
        byteRate: buffer.readUInt32LE(dataStart + 8),
        blockAlign: buffer.readUInt16LE(dataStart + 12),
        bits: buffer.readUInt16LE(dataStart + 14),
      };
    } else if (id === "data") {
      dataOffset = dataStart;
      // Every byte after the data header is payload a cut could hand
      // out, whatever the chunk size field claims.
      dataSize = buffer.length - dataStart;
      break;
    }
    const step = 8 + size + (size % 2);
    if (step <= 0) break;
    offset += step;
  }
  if (!fmt || fmt.audioFormat !== 1 || dataOffset < 0) return null;
  // byteRate/blockAlign must agree with the derived frame size and
  // rate (sampleRate x blockAlign). A header that disagrees is lying
  // about its duration: reject the layout so the cut falls back to
  // the stored duration under the byte ceiling, never to the lie.
  // Plausibility as well as consistency: 768 kHz / 64 channels / 64
  // bits can agree with itself and still be a lie. Outside real PCM
  // bounds the layout is rejected; the cut then uses the stored
  // duration under the byte ceiling instead of the claimed rate.
  if (!(fmt.channels >= 1 && fmt.channels <= 8)) return null;
  if (!(fmt.sampleRate >= 8000 && fmt.sampleRate <= 384000)) return null;
  if (![8, 16, 24, 32].includes(fmt.bits)) return null;
  if (fmt.blockAlign !== fmt.channels * Math.ceil(fmt.bits / 8)) return null;
  if (fmt.byteRate !== fmt.sampleRate * fmt.blockAlign) return null;
  return { fmt, dataOffset, dataSize, block: fmt.blockAlign };
}

function buildPcmWav(fmt, samples) {
  const header = Buffer.alloc(44);
  const dataSize = samples.length;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(fmt.channels || 1, 22);
  header.writeUInt32LE(fmt.sampleRate, 24);
  header.writeUInt32LE(fmt.byteRate, 28);
  header.writeUInt16LE(fmt.blockAlign || 1, 32);
  header.writeUInt16LE(fmt.bits || 16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, samples]);
}

// Declared duration/bitrate/mediaType are uploader claims. A preview
// cut trusts the container headers first (cross-checked against each
// other and against the stored duration — the LONGEST reading wins),
// and never hands out more than a byte ceiling for the preview length
// (a generous max bitrate) whatever any of them says. When the claims
// disagree about the media kind, the stricter (audio) ceiling applies.
const PREVIEW_CEILING_BPS = { audio: 512_000, video: 12_000_000, stream: 12_000_000 };

/**
 * Iterate MP4 boxes in [start,end): yields {type,start,end,boxStart}
 * payload spans. A malformed header (size smaller than the header,
 * or a box claiming past the parent end) terminates the walk:
 * onMalformed(remainingBytes) reports how much of the parent was
 * left unexamined, so a substantial remainder can distrust the
 * short claim instead of silently swallowing hidden boxes.
 */
function* mp4Boxes(buffer, start, end, onMalformed = null) {
  let off = start;
  const limit = Math.min(end, buffer.length);
  while (off + 8 <= limit) {
    let size = buffer.readUInt32BE(off);
    const type = buffer.toString("ascii", off + 4, off + 8);
    let header = 8;
    if (size === 1) {
      if (off + 16 > limit) return;
      size = Number(buffer.readBigUInt64BE(off + 8));
      header = 16;
    } else if (size === 0) {
      size = limit - off;
    }
    if (!(size >= header)) {
      if (onMalformed) onMalformed(limit - off);
      return;
    }
    const boxEnd = Math.min(limit, off + size);
    yield { type, start: off + header, end: boxEnd, boxStart: off };
    if (off + size > limit) {
      if (onMalformed) onMalformed(limit - off);
      return;
    }
    off += size;
  }
}

function mp4Child(buffer, span, type, onMalformed = null) {
  for (const box of mp4Boxes(buffer, span.start, span.end, onMalformed)) {
    if (box.type === type) return box;
  }
  return null;
}

/** True when a singleton box type appears more than once in its parent. */
function mp4HasDuplicateChild(buffer, span, types, onMalformed = null) {
  if (!span) return false;
  const seen = new Set();
  const wanted = new Set(types);
  for (const box of mp4Boxes(buffer, span.start, span.end, onMalformed)) {
    if (!wanted.has(box.type)) continue;
    if (seen.has(box.type)) return true;
    seen.add(box.type);
  }
  return false;
}

/** timescale/duration pair from an mvhd/mdhd-shaped payload. */
function mp4TimescaleDuration(buffer, box) {
  if (!box || box.start >= buffer.length) return null;
  const version = buffer[box.start];
  let timescale; let duration;
  if (version === 1) {
    if (box.start + 32 > box.end) return null;
    timescale = buffer.readUInt32BE(box.start + 20);
    duration = Number(buffer.readBigUInt64BE(box.start + 24));
  } else {
    if (box.start + 20 > box.end) return null;
    timescale = buffer.readUInt32BE(box.start + 12);
    duration = buffer.readUInt32BE(box.start + 16);
  }
  if (!(timescale > 0) || !(duration > 0)) return null;
  return { timescale, duration, sec: duration / timescale };
}

// Codec entry types in stsd, and the PCM samples one coded frame
// carries. The sample-count floor uses the SMALLEST frame a codec
// can carry, so it is a true lower bound on duration: AAC frames are
// 1024 samples, MP3-in-MP4 1152, AC-3 1536, Opus as little as 120
// (2.5 ms at 48 kHz), raw PCM one sample per sample (still a floor:
// count / rate). An unknown audio codec gets a conservative
// 1024-sample floor and a distrust flag — never a free pass.
const MP4_AUDIO_CODECS = {
  mp4a: 1024, "ac-3": 1536, "ec-3": 1536, ".mp3": 1152, Opus: 120,
  alac: 1024, fLaC: 1024, samr: 160, sawb: 320, g719: 640, g726: 80,
  QDM2: 1024, QDMC: 1024, ima4: 64, MAC3: 1024, MAC6: 1024,
  ulaw: 1, alaw: 1, sowt: 1, twos: 1, in24: 1, in32: 1, fl32: 1,
  fl64: 1, lpcm: 1, s16l: 1, s16b: 1, s24l: 1, s32l: 1, "raw ": 1,
};
const MP4_VIDEO_CODECS = new Set([
  "avc1", "avc2", "avc3", "avc4", "hev1", "hvc1", "vp08", "vp09", "av01",
  "mp4v", "encv", "s263", "h263", "h264", "mjpa", "mjp2", "jpeg", "png ",
  "dvh1", "dvhe", "SVQ1", "SVQ3", "mp4s",
]);
// Subtitle/text/metadata entries are neither audio nor video proof.
const MP4_OTHER_CODECS = new Set([
  "tx3g", "text", "sbtl", "subt", "stpp", "wvtt", "clcp", "meta",
  "tmcd", "alis", "url ", "urn ", "hint", "rtp ", "srtp",
]);
// A video sample is a frame; no real track exceeds this rate, so
// sample count / 240 floors a video track's duration.
const MP4_MAX_VIDEO_FPS = 240;
const MP4_UNKNOWN_AUDIO_FRAME_SAMPLES = 1024;

/**
 * Stsd entries up to an inspection cap: codec type, and audio
 * channels/sample rate. Entries past the cap are not inspected —
 * `truncated` records that they exist (declared count or further
 * boxes), so samples mapped to them are charged as unknown rather
 * than as whichever inspected entries happen to precede them.
 */
function mp4StsdEntries(buffer, stbl, onMalformed = null) {
  const stsd = stbl && mp4Child(buffer, stbl, "stsd", onMalformed);
  if (!stsd || stsd.start + 8 > stsd.end) return { entries: [], truncated: false };
  const declaredCount = buffer.readUInt32BE(stsd.start + 4);
  const entries = [];
  let truncated = declaredCount > 64;
  for (const entry of mp4Boxes(buffer, stsd.start + 8, stsd.end, onMalformed)) {
    if (entries.length >= 64) { truncated = true; break; }
    const out = { codec: entry.type, channels: 0, sampleRate: 0 };
    // AudioSampleEntry layout (channels +16, 16.16 rate +24) is
    // shared by mp4a and most other audio entries, known or not.
    if (entry.start + 28 <= entry.end) {
      out.channels = buffer.readUInt16BE(entry.start + 16);
      out.sampleRate = buffer.readUInt32BE(entry.start + 24) >> 16;
    }
    entries.push(out);
  }
  return { entries, truncated };
}

function mp4EntryClass(codec) {
  if (codec in MP4_AUDIO_CODECS) return "audio";
  if (MP4_VIDEO_CODECS.has(codec)) return "video";
  if (MP4_OTHER_CODECS.has(codec)) return "other";
  return "unknown";
}

/**
 * Seconds one sample of this entry must carry, as a floor. Audio
 * uses the smaller plausible reading of stsd sample rate and mdhd
 * timescale, so one inflated header cannot shrink the floor; with
 * no plausible rate the floor is computed at the highest plausible
 * rate and flagged uncomputable. Unknown entries are charged as
 * audio (strictest kind, conservative frame size).
 */
function mp4PerSampleSec(entry, timescale) {
  const cls = mp4EntryClass(entry.codec);
  if (cls === "video") return { sec: 1 / MP4_MAX_VIDEO_FPS, cls, uncomputable: false };
  if (cls === "other") return { sec: 0, cls, uncomputable: false };
  const frameSamples = cls === "audio"
    ? MP4_AUDIO_CODECS[entry.codec] : MP4_UNKNOWN_AUDIO_FRAME_SAMPLES;
  let minRate = Infinity;
  for (const r of [entry.sampleRate, timescale]) {
    if (r >= 8000 && r <= 192000 && r < minRate) minRate = r;
  }
  if (!Number.isFinite(minRate)) {
    return { sec: frameSamples / 192000, cls, uncomputable: true };
  }
  return { sec: frameSamples / minRate, cls, uncomputable: false };
}

/**
 * Sample sizes from stsz (uniform or table) and stz2 (compact
 * table), as a reader: sizeAt(index) is the size or null when the
 * tables do not carry that sample (count past the table, truncated
 * entries). Used to locate Opus samples and read their TOC bytes.
 */
function mp4SampleSizeReader(buffer, stbl, onMalformed = null) {
  let uniform = 0;
  let count = 0;
  let tableStart = -1;
  let tableEntries = 0;
  const stsz = stbl && mp4Child(buffer, stbl, "stsz", onMalformed);
  if (stsz && stsz.start + 12 <= stsz.end) {
    uniform = buffer.readUInt32BE(stsz.start + 4);
    count = buffer.readUInt32BE(stsz.start + 8);
    tableStart = stsz.start + 12;
    tableEntries = Math.floor((stsz.end - tableStart) / 4);
  }
  let compactField = 0;
  let compactCount = 0;
  let compactStart = -1;
  const stz2 = stbl && mp4Child(buffer, stbl, "stz2", onMalformed);
  if (stz2 && stz2.start + 12 <= stz2.end) {
    compactField = buffer[stz2.start + 7];
    compactCount = buffer.readUInt32BE(stz2.start + 8);
    compactStart = stz2.start + 12;
  }
  return {
    count: Math.max(count, compactCount),
    sizeAt(index) {
      if (uniform > 0 && index < count) return uniform;
      if (index < count && index < tableEntries) {
        return buffer.readUInt32BE(tableStart + index * 4);
      }
      if (index < compactCount) {
        if (compactField === 4) {
          const at = compactStart + (index >> 1);
          if (at < buffer.length) {
            return index % 2 ? buffer[at] & 0x0f : buffer[at] >> 4;
          }
        } else if (compactField === 8) {
          const at = compactStart + index;
          if (at < buffer.length) return buffer[at];
        } else if (compactField === 16) {
          const at = compactStart + index * 2;
          if (at + 2 <= buffer.length) return buffer.readUInt16BE(at);
        }
      }
      return null;
    },
  };
}

/** Chunk offsets from stco/co64: declared count + readable offsets. */
function mp4ChunkOffsets(buffer, stbl, onMalformed = null) {
  const lists = [];
  let count = 0;
  for (const type of ["stco", "co64"]) {
    const box = stbl && mp4Child(buffer, stbl, type, onMalformed);
    if (!box || box.start + 8 > box.end) continue;
    const declared = buffer.readUInt32BE(box.start + 4);
    count = Math.max(count, declared);
    const entryBytes = type === "co64" ? 8 : 4;
    const available = Math.min(declared,
      Math.floor((box.end - (box.start + 8)) / entryBytes));
    const offsets = [];
    for (let k = 0; k < available; k++) {
      const at = box.start + 8 + k * entryBytes;
      offsets.push(type === "co64"
        ? Number(buffer.readBigUInt64BE(at)) : buffer.readUInt32BE(at));
    }
    lists.push(offsets);
  }
  const offsets = lists[0] || [];
  // stco+co64 both present but disagreeing: which offsets a player
  // honours is ambiguous, so Opus locations from them distrust.
  let disagree = false;
  if (lists.length > 1) {
    const [a, b] = lists;
    for (let k = 0; k < Math.max(a.length, b.length); k++) {
      if (a[k] !== b[k]) { disagree = true; break; }
    }
  }
  return { count, offsets, disagree };
}

/**
 * MP4/MOV probe: duration is the longest reading among mvhd, each
 * track's tkhd (movie timescale), mdhd (media timescale), stts sample
 * table, edit list, a sample-count floor, and fragmented moof/trun
 * sample durations — a short mvhd cannot hide a long track, and a
 * lying stts delta cannot hide ten thousand AAC frames. Sample
 * counts come from stts, stsz, stz2, and stsc x stco/co64 chunk
 * totals, mapped to stsd descriptions by stsc (and by tfhd
 * sample-description-index for fragments): ALL stsd entries count,
 * not just the first, and unmapped samples are charged to the
 * strictest entry. Kind is proven by mapped samples — a video entry
 * no sample maps to proves nothing, an mp4a-mapped track is audio
 * whatever its hdlr claims, and an unknown codec is audio-strict
 * and distrusted whatever handler (meta/text/…) the track declares.
 * Samples mapped past the stsd inspection cap, or to no inspected
 * entry at all, are unknown and distrusted. A duplicate moov never
 * replaces the first (players read the first) and distrusts the
 * file; so does a duplicate singleton box inside its proper parent
 * (mvhd/mvex in moov, tkhd/edts/mdia in trak, elst in edts,
 * mdhd/hdlr/minf in mdia, stbl in minf,
 * stsd/stts/stsz/stz2/stsc/stco/co64 in stbl, tfhd/tfdt in traf) —
 * the first stands as the reading and the duplicate distrusts the
 * short claim, identical copies included. The stsz+stz2 and
 * stco+co64 pairs are not duplicates of each other, and mvex holds
 * one trex per track: a second trex for the same track distrusts
 * and never replaces the first track's fragment defaults, exactly
 * as a second tfhd/tfdt never replaces the first's defaults or
 * base decode time for later truns. Traf children out of spec
 * order (tfhd, tfdt, trun(s), sdtp) distrust the short claim;
 * the fragment is still read two-pass so a late tfhd/tfdt cannot
 * hide its defaults or base decode time from an early trun.
 * Duplicate stsc
 * firstChunk entries are ambiguous and charged
 * to the strictest candidate; the stsc walk is linear in table
 * plus chunk count, and maxima over table-sized collections are
 * loops, never argument spreads that overflow the stack. A trun with no per-sample entries
 * (entrySize 0) is read arithmetically from the tfhd/trex
 * defaults — its declared count can be in the billions inside a
 * few bytes of box, so it must never drive a per-sample loop;
 * fragmented Opus TOC inspection is likewise capped cumulatively
 * across truns, with uninspected samples distrusted at the
 * minimum floor instead of iterated. Entry-bearing truns are
 * capped cumulatively too: duration/size entries are read in
 * detail (and sizes materialised, only where Opus inspection
 * will read them) up to the cap, and past it samples are counted
 * and floored arithmetically from the defaults and distrusted —
 * a size table present in the box is never stored whole. Opus samples floor by their actual
 * TOC frame durations read at the sample offsets (stsc/stco/co64 +
 * stsz/stz2 sizes, or trun data-offset + sizes in fragments), not
 * the 120-sample minimum; Opus samples that cannot be located or
 * whose TOC is invalid distrust the short claim. No audio/video
 * sample evidence at all
 * (subtitle/metadata tracks only) is unproven at the audio ceiling.
 * `distrustShort` marks claim-only or unproven evidence (no samples,
 * unknown codec, uncomputable floor rate, ambiguous mixed mapping):
 * a stored duration derived from the same headers does not
 * corroborate it.
 */
// Math.max(...values) overflows the argument stack once values
// runs to hundreds of thousands (duplicate stsc groups, per-track
// readings) and throws out of the probe; the maximum is a loop.
function maxOf(values) {
  let max = -Infinity;
  for (const value of values) if (value > max) max = value;
  return max;
}

function mp4Probe(buffer) {
  // Malformed-header termination leaving substantial bytes of a
  // parent unexamined distrusts the short claim (small trailing
  // garbage does not).
  let malformedTermination = false;
  const onMalformed = (remaining) => {
    if (remaining > 4096) malformedTermination = true;
  };
  const top = [...mp4Boxes(buffer, 0, buffer.length, onMalformed)];
  let moov = null;
  let duplicateMoov = false;
  let hasMoof = false;
  let brand = "";
  for (const box of top) {
    if (box.type === "ftyp") brand = buffer.toString("ascii", box.start, Math.min(box.end, box.start + 4));
    if (box.type === "moof") hasMoof = true;
    if (box.type === "moov") {
      if (!moov) moov = box;
      else duplicateMoov = true;
    }
  }
  if (!moov && !hasMoof) return null;
  const readings = [];
  const trackList = [];
  const tracks = new Map(); // trackId -> track record
  let movieTimescale = 0;
  let duplicateSingleton = false;
  if (moov) {
    if (mp4HasDuplicateChild(buffer, moov, ["mvhd", "mvex"], onMalformed)) duplicateSingleton = true;
    const mvhd = mp4TimescaleDuration(buffer, mp4Child(buffer, moov, "mvhd", onMalformed));
    if (mvhd) { readings.push(mvhd.sec); movieTimescale = mvhd.timescale; }
    for (const trak of mp4Boxes(buffer, moov.start, moov.end, onMalformed)) {
      if (trak.type !== "trak") continue;
      let trackId = 0;
      const tkhd = mp4Child(buffer, trak, "tkhd", onMalformed);
      if (tkhd && tkhd.start < buffer.length) {
        const version = buffer[tkhd.start];
        if (version === 1 && tkhd.start + 36 <= tkhd.end) {
          trackId = buffer.readUInt32BE(tkhd.start + 20);
          const duration = Number(buffer.readBigUInt64BE(tkhd.start + 28));
          if (duration > 0 && movieTimescale > 0) readings.push(duration / movieTimescale);
        } else if (version !== 1 && tkhd.start + 24 <= tkhd.end) {
          trackId = buffer.readUInt32BE(tkhd.start + 12);
          const duration = buffer.readUInt32BE(tkhd.start + 20);
          if (duration > 0 && movieTimescale > 0) readings.push(duration / movieTimescale);
        }
      }
      if (mp4HasDuplicateChild(buffer, trak, ["tkhd", "edts"], onMalformed)) {
        duplicateSingleton = true;
      }
      const edts = mp4Child(buffer, trak, "edts", onMalformed);
      if (mp4HasDuplicateChild(buffer, edts, ["elst"], onMalformed)) duplicateSingleton = true;
      const elst = edts && mp4Child(buffer, edts, "elst", onMalformed);
      if (elst && movieTimescale > 0 && elst.start + 8 <= elst.end) {
        const version = buffer[elst.start];
        const count = buffer.readUInt32BE(elst.start + 4);
        const entry = version === 1 ? 20 : 12;
        let total = 0;
        for (let k = 0; k < count && elst.start + 8 + (k + 1) * entry <= elst.end; k++) {
          const at = elst.start + 8 + k * entry;
          total += version === 1 ? Number(buffer.readBigUInt64BE(at)) : buffer.readUInt32BE(at);
        }
        if (total > 0) readings.push(total / movieTimescale);
      }
      if (mp4HasDuplicateChild(buffer, trak, ["mdia"], onMalformed)) duplicateSingleton = true;
      const mdia = mp4Child(buffer, trak, "mdia", onMalformed);
      if (!mdia) continue;
      if (mp4HasDuplicateChild(buffer, mdia, ["mdhd", "hdlr", "minf"], onMalformed)) {
        duplicateSingleton = true;
      }
      const mdhd = mp4TimescaleDuration(buffer, mp4Child(buffer, mdia, "mdhd", onMalformed));
      if (mdhd) readings.push(mdhd.sec);
      const timescale = mdhd?.timescale
        || (() => {
          const box = mp4Child(buffer, mdia, "mdhd", onMalformed);
          if (!box || box.start >= buffer.length) return 0;
          const v = buffer[box.start];
          if (v === 1 && box.start + 24 <= box.end) return buffer.readUInt32BE(box.start + 20);
          if (v !== 1 && box.start + 16 <= box.end) return buffer.readUInt32BE(box.start + 12);
          return 0;
        })();
      let hdlrKind = null;
      const hdlr = mp4Child(buffer, mdia, "hdlr", onMalformed);
      if (hdlr && hdlr.start + 12 <= hdlr.end) {
        const h = buffer.toString("ascii", hdlr.start + 8, hdlr.start + 12);
        if (h === "vide") hdlrKind = "video";
        else if (h === "soun") hdlrKind = "audio";
        else if (["text", "sbtl", "subt", "hint", "meta"].includes(h)) hdlrKind = "other";
      }
      const minf = mp4Child(buffer, mdia, "minf", onMalformed);
      if (mp4HasDuplicateChild(buffer, minf, ["stbl"], onMalformed)) duplicateSingleton = true;
      const stbl = minf && mp4Child(buffer, minf, "stbl", onMalformed);
      if (mp4HasDuplicateChild(buffer, stbl,
        ["stsd", "stts", "stsz", "stz2", "stsc", "stco", "co64"], onMalformed)) {
        duplicateSingleton = true;
      }
      const { entries, truncated: stsdTruncated } = mp4StsdEntries(buffer, stbl, onMalformed);
      let sttsCount = 0;
      const stts = stbl && mp4Child(buffer, stbl, "stts", onMalformed);
      if (stts && stts.start + 8 <= stts.end) {
        const count = buffer.readUInt32BE(stts.start + 4);
        let units = 0;
        for (let k = 0; k < count && stts.start + 8 + (k + 1) * 8 <= stts.end; k++) {
          const at = stts.start + 8 + k * 8;
          sttsCount += buffer.readUInt32BE(at);
          units += buffer.readUInt32BE(at) * buffer.readUInt32BE(at + 4);
        }
        if (units > 0 && timescale > 0) readings.push(units / timescale);
      }
      let sizeCount = 0;
      const stsz = stbl && mp4Child(buffer, stbl, "stsz", onMalformed);
      if (stsz && stsz.start + 12 <= stsz.end) {
        sizeCount = buffer.readUInt32BE(stsz.start + 8);
      }
      const stz2 = stbl && mp4Child(buffer, stbl, "stz2", onMalformed);
      if (stz2 && stz2.start + 12 <= stz2.end) {
        sizeCount = Math.max(sizeCount, buffer.readUInt32BE(stz2.start + 8));
      }
      // stsc: (firstChunk, samplesPerChunk, descriptionIndex) ranges
      // over the stco/co64 chunk count map samples to descriptions.
      const stscEntries = [];
      const stsc = stbl && mp4Child(buffer, stbl, "stsc", onMalformed);
      if (stsc && stsc.start + 8 <= stsc.end) {
        const count = buffer.readUInt32BE(stsc.start + 4);
        for (let k = 0; k < count && stsc.start + 8 + (k + 1) * 12 <= stsc.end; k++) {
          const at = stsc.start + 8 + k * 12;
          stscEntries.push({
            firstChunk: buffer.readUInt32BE(at),
            samplesPerChunk: buffer.readUInt32BE(at + 4),
            descIndex: buffer.readUInt32BE(at + 8),
          });
        }
      }
      const chunkOffsets = mp4ChunkOffsets(buffer, stbl, onMalformed);
      const chunkCount = chunkOffsets.count;
      const descSamples = new Array(entries.length).fill(0);
      let mappedSamples = 0;
      let stscSamples = 0;
      // Samples mapped to an uninspected description (past the stsd
      // cap, or no such entry) and samples whose description is
      // ambiguous between duplicate firstChunk entries.
      let unknownSamples = 0;
      let ambiguousSamples = 0;
      const ambiguousIdx = new Set();
      let ambiguousUnknown = false;
      let duplicateAmbiguous = false;
      // Sorted once, in place, and reused by the Opus chunk
      // walk below — no spread copy or second sort of a
      // table-sized array.
      const sortedStsc = stscEntries.length && chunkCount > 0
        ? stscEntries.sort((a, b) => a.firstChunk - b.firstChunk)
        : stscEntries;
      if (stscEntries.length && chunkCount > 0) {
        const sorted = sortedStsc;
        // Group duplicate firstChunk entries: they claim the same
        // chunk range, so no one of them silently wins the range.
        const groups = [];
        for (const entry of sorted) {
          const firstChunk = Math.max(1, entry.firstChunk);
          const group = groups[groups.length - 1];
          if (group && group.firstChunk === firstChunk) group.entries.push(entry);
          else groups.push({ firstChunk, entries: [entry] });
        }
        for (let k = 0; k < groups.length; k++) {
          const group = groups[k];
          const lastChunk = k + 1 < groups.length
            ? Math.min(chunkCount, groups[k + 1].firstChunk - 1) : chunkCount;
          const chunks = Math.max(0, lastChunk - group.firstChunk + 1);
          if (chunks === 0) continue;
          // Strictest sample total any candidate claims for the range.
          let maxSamplesPerChunk = 0;
          for (const e of group.entries) {
            if (e.samplesPerChunk > maxSamplesPerChunk) {
              maxSamplesPerChunk = e.samplesPerChunk;
            }
          }
          const samples = chunks * maxSamplesPerChunk;
          stscSamples += samples;
          const descIndexes = new Set();
          for (const e of group.entries) descIndexes.add(e.descIndex);
          if (descIndexes.size === 1) {
            const [descIndex] = descIndexes;
            mappedSamples += samples;
            if (descIndex >= 1 && descIndex <= entries.length) {
              descSamples[descIndex - 1] += samples;
            } else {
              unknownSamples += samples;
            }
          } else {
            // Ambiguous description: charged to the strictest
            // candidate below, never to the last entry in the table.
            duplicateAmbiguous = true;
            ambiguousSamples += samples;
            mappedSamples += samples;
            for (const descIndex of descIndexes) {
              if (descIndex >= 1 && descIndex <= entries.length) {
                ambiguousIdx.add(descIndex - 1);
              } else {
                ambiguousUnknown = true;
              }
            }
          }
        }
      }
      const sampleCount = Math.max(sttsCount, sizeCount, mappedSamples, stscSamples);
      const unmappedSamples = Math.max(0, sampleCount - mappedSamples);
      // Opus samples floor by actual TOC durations read at their
      // chunk offsets, not the 120-sample minimum. Samples mapped
      // to an Opus description (or ambiguous/unmapped samples that
      // could be Opus) that cannot be located — no stsc/stco, a
      // size table with no entry, offsets past EOF, disagreeing
      // stco/co64 — or whose TOC is invalid distrust the claim.
      let opusSamples = 0;
      let opusDistrust = false;
      const opusIdx = entries
        .map((entry, idx) => (entry.codec === "Opus" ? idx : -1))
        .filter((idx) => idx >= 0);
      const opusIdxSet = new Set(opusIdx);
      if (opusIdx.length) {
        const expected = opusIdx.reduce((sum, idx) => sum + descSamples[idx], 0)
          + (opusIdx.some((idx) => ambiguousIdx.has(idx)) ? ambiguousSamples : 0)
          + unmappedSamples;
        if (expected > 0) {
          if (chunkOffsets.disagree) opusDistrust = true;
          const sizeReader = mp4SampleSizeReader(buffer, stbl, onMalformed);
          const sorted = sortedStsc;
          let sampleIndex = 0;
          let inspected = 0;
          let iterated = 0;
          // Walk the sorted entries once alongside the chunks:
          // the applicable group is the entries with the greatest
          // firstChunk not past this chunk. Rescanning the table
          // per chunk is quadratic in table size (60k entries x
          // 60k chunks behind ~1 MB of tables), and recomputing
          // the group maximum per chunk is quadratic in a large
          // duplicate group, so both advance with the pointer.
          let sortedIdx = 0;
          let applicable = [];
          let applicableFirst = 0;
          let samplesPerChunk = 0;
          let opusCandidate = false;
          for (let chunk = 1; chunk <= chunkCount; chunk++) {
            if (chunk > chunkOffsets.offsets.length) {
              opusDistrust = true; // chunk offsets past the table
              break;
            }
            let groupChanged = false;
            while (sortedIdx < sorted.length
              && Math.max(1, sorted[sortedIdx].firstChunk) <= chunk) {
              const firstChunk = Math.max(1, sorted[sortedIdx].firstChunk);
              if (firstChunk > applicableFirst) {
                applicable = [sorted[sortedIdx]];
                applicableFirst = firstChunk;
              } else {
                applicable.push(sorted[sortedIdx]);
              }
              groupChanged = true;
              sortedIdx += 1;
            }
            if (!applicable.length) { opusDistrust = true; break; }
            if (groupChanged) {
              samplesPerChunk = 0;
              opusCandidate = false;
              for (const e of applicable) {
                if (e.samplesPerChunk > samplesPerChunk) {
                  samplesPerChunk = e.samplesPerChunk;
                }
                if (opusIdxSet.has(e.descIndex - 1)) opusCandidate = true;
              }
            }
            let offset = chunkOffsets.offsets[chunk - 1];
            for (let s = 0; s < samplesPerChunk; s++) {
              if (iterated >= 5_000_000) { opusDistrust = true; break; }
              iterated += 1;
              const size = sizeReader.sizeAt(sampleIndex);
              if (opusCandidate) {
                if (size == null || size <= 0 || offset == null
                  || offset < 0 || offset + size > buffer.length) {
                  opusDistrust = true;
                } else {
                  const samples = opusPacketDurationSamples(buffer, offset, size);
                  if (samples == null) {
                    opusDistrust = true;
                    opusSamples += 120;
                  } else {
                    opusSamples += samples;
                  }
                  inspected += 1;
                }
              }
              if (size == null) {
                // Following samples in this chunk cannot be located;
                // keep the size-table index aligned for later chunks.
                sampleIndex += samplesPerChunk - s;
                break;
              }
              if (offset != null) offset += size;
              sampleIndex += 1;
            }
            if (iterated >= 5_000_000) break;
          }
          if (inspected < expected) opusDistrust = true;
        }
      }
      const track = {
        timescale, hdlrKind, entries, descSamples, stsdTruncated,
        // Precomputed so the per-trun Opus check is O(1), never
        // a scan of the entry list per fragment.
        hasOpusEntry: opusIdx.length > 0,
        unknownSamples, ambiguousSamples, ambiguousIdx, ambiguousUnknown,
        duplicateAmbiguous, unmappedSamples, sampleCount,
        opusSamples, opusDistrust,
        fragDescSamples: new Array(entries.length).fill(0),
        fragUnmappedSamples: 0, fragUnknownSamples: 0, fragSamples: 0,
      };
      trackList.push(track);
      if (trackId > 0) tracks.set(trackId, track);
      else tracks.set(-tracks.size - 1, track);
    }
  }

  // Fragmented MP4: samples live in moof/traf/trun, defaults in
  // tfhd/trex, fragment start times in tfdt, description selection
  // in tfhd's sample-description-index. Sum per track.
  const trexDefaults = new Map();
  const mvex = moov && mp4Child(buffer, moov, "mvex", onMalformed);
  if (mvex) {
    for (const trex of mp4Boxes(buffer, mvex.start, mvex.end, onMalformed)) {
      if (trex.type !== "trex") continue;
      if (trex.start + 20 > trex.end) { duplicateSingleton = true; continue; }
      const trexTrackId = buffer.readUInt32BE(trex.start + 4);
      // One trex per track: a second for the same track distrusts
      // and the first defaults stand — never last-wins.
      if (trexDefaults.has(trexTrackId)) { duplicateSingleton = true; continue; }
      trexDefaults.set(trexTrackId, {
        duration: buffer.readUInt32BE(trex.start + 12),
        descIndex: buffer.readUInt32BE(trex.start + 8),
        size: trex.start + 20 <= trex.end
          ? buffer.readUInt32BE(trex.start + 16) : 0,
      });
    }
  }
  const frag = new Map(); // trackId -> { units, samples, endUnits, descSamples:Map, unmapped }
  const fragTruns = []; // sample locations, for Opus TOC inspection
  // Cumulative detail budget for entry-bearing truns: entries
  // read one by one (and size tables materialised) across every
  // trun in the file. Past it the reading is arithmetic.
  const TRUN_DETAIL_CAP = 5_000_000;
  let trunDetailUsed = 0;
  let trunDetailCapExceeded = false;
  let fragDataEnd = null; // implicit base for the next traf
  let outOfOrderTraf = false;
  for (const moof of top) {
    if (moof.type !== "moof") continue;
    for (const traf of mp4Boxes(buffer, moof.start, moof.end, onMalformed)) {
      if (traf.type !== "traf") continue;
      let trackId = 0;
      let defaultDuration = 0;
      let defaultSize = 0;
      let descIndex = 0;
      let baseDataOffset = null;
      let defaultBaseIsMoof = false;
      let trafCursor = null;
      let baseDecode = null;
      let seenTfhd = false;
      let seenTfdt = false;
      const trafBoxes = [...mp4Boxes(buffer, traf.start, traf.end, onMalformed)];
      // Spec order is tfhd, tfdt, trun(s), sdtp. Any decrease in
      // that rank is out of order and distrusts; processing is
      // two-pass (tfhd/tfdt first, then truns) so the fragment
      // reading still counts wherever the boxes were spelled.
      const trafRank = { tfhd: 0, tfdt: 1, trun: 2, sdtp: 3 };
      let maxRank = -1;
      for (const box of trafBoxes) {
        const rank = trafRank[box.type];
        if (rank == null) continue;
        if (rank < maxRank) outOfOrderTraf = true;
        maxRank = Math.max(maxRank, rank);
      }
      for (const pass of [0, 1]) {
      for (const box of trafBoxes) {
        if (pass === 0 && box.type === "trun") continue;
        if (pass === 1 && box.type !== "trun") continue;
        if (box.type === "tfhd") {
          // One tfhd per traf: a second distrusts and its track /
          // defaults never replace the first's for later truns,
          // even when the first was too short to read.
          if (seenTfhd || box.start + 8 > box.end) {
            duplicateSingleton = true; seenTfhd = true; continue;
          }
          seenTfhd = true;
          const flags = buffer.readUInt32BE(box.start) & 0xffffff;
          trackId = buffer.readUInt32BE(box.start + 4);
          defaultBaseIsMoof = (flags & 0x020000) !== 0;
          let at = box.start + 8;
          if (flags & 0x000001) { // base-data-offset
            if (at + 8 <= box.end) {
              baseDataOffset = Number(buffer.readBigUInt64BE(at));
            }
            at += 8;
          }
          if (flags & 0x000002) { // sample-description-index
            if (at + 4 <= box.end) descIndex = buffer.readUInt32BE(at);
            at += 4;
          }
          if (flags & 0x000008) { // default-sample-duration
            if (at + 4 <= box.end) defaultDuration = buffer.readUInt32BE(at);
            at += 4;
          }
          if (flags & 0x000010) { // default-sample-size
            if (at + 4 <= box.end) defaultSize = buffer.readUInt32BE(at);
            at += 4;
          }
          const trex = trexDefaults.get(trackId);
          if (!defaultDuration) defaultDuration = trex?.duration || 0;
          if (!defaultSize) defaultSize = trex?.size || 0;
          if (!descIndex) descIndex = trex?.descIndex || 0;
        } else if (box.type === "tfdt") {
          // One tfdt per traf: a second distrusts and the first
          // base decode time stands.
          if (seenTfdt || box.start + 8 > box.end) {
            duplicateSingleton = true; seenTfdt = true; continue;
          }
          seenTfdt = true;
          baseDecode = buffer[box.start] === 1 && box.start + 12 <= box.end
            ? Number(buffer.readBigUInt64BE(box.start + 4))
            : buffer.readUInt32BE(box.start + 4);
        } else if (box.type === "trun" && box.start + 8 <= box.end) {
          const flags = buffer.readUInt32BE(box.start) & 0xffffff;
          const count = buffer.readUInt32BE(box.start + 4);
          let at = box.start + 8;
          let dataOffset = null;
          if (flags & 0x000001) { // data-offset (signed, from base)
            if (at + 4 <= box.end) dataOffset = buffer.readInt32BE(at);
            at += 4;
          }
          if (flags & 0x000004) at += 4; // first-sample-flags
          const entrySize = ((flags & 0x100) ? 4 : 0) + ((flags & 0x200) ? 4 : 0)
            + ((flags & 0x400) ? 4 : 0) + ((flags & 0x800) ? 4 : 0);
          let units = 0;
          let counted = 0;
          let dataBytes = 0;
          // Sizes are materialised only where fragmented Opus
          // inspection will read them, and only up to the detail
          // cap; every other size table is summed, never stored.
          const fragTrack = tracks.get(trackId)
            || (trackList.length === 1 ? trackList[0] : null);
          const opusCandidate = !!fragTrack && (descIndex >= 1
            ? fragTrack.entries[descIndex - 1]?.codec === "Opus"
            : fragTrack.hasOpusEntry);
          const sizes = (flags & 0x200) && opusCandidate ? [] : null;
          if (entrySize === 0) {
            // No per-sample entries: every sample takes the
            // defaults. Arithmetic only — a declared count in the
            // billions inside a tiny box must not loop.
            counted = count;
            units = count * defaultDuration;
            dataBytes = counted * defaultSize;
          } else {
            // Entries present in the box bound the detail loop,
            // however large the declared count claims to be, and
            // the cumulative cap bounds it across truns: past the
            // cap, samples are counted and floored arithmetically
            // (exact when the entries carry neither duration nor
            // size; a default-based floor plus distrust when they
            // do) instead of being read or stored one by one.
            const present = Math.min(count,
              Math.max(0, Math.floor((box.end - at) / entrySize)));
            counted = present;
            if (!(flags & 0x300)) {
              units = present * defaultDuration;
              dataBytes = counted * defaultSize;
            } else {
              const detail = Math.min(present,
                Math.max(0, TRUN_DETAIL_CAP - trunDetailUsed));
              trunDetailUsed += detail;
              if (detail < present) trunDetailCapExceeded = true;
              let sizeSum = 0;
              for (let k = 0; k < detail; k++) {
                units += (flags & 0x100)
                  ? buffer.readUInt32BE(at) : defaultDuration;
                if (flags & 0x200) {
                  const size = buffer.readUInt32BE(
                    at + ((flags & 0x100) ? 4 : 0));
                  sizeSum += size;
                  if (sizes) sizes.push(size);
                }
                at += entrySize;
              }
              const rest = present - detail;
              units += rest * defaultDuration;
              dataBytes = (flags & 0x200)
                ? sizeSum + rest * defaultSize
                : counted * defaultSize;
            }
          }
          // Sample location: explicit base-data-offset, else
          // default-base-is-moof, else the end of the previous
          // fragment's data (the moof start for the first).
          const base = baseDataOffset != null ? baseDataOffset
            : defaultBaseIsMoof ? moof.boxStart
              : fragDataEnd != null ? fragDataEnd : moof.boxStart;
          const dataStart = base + (dataOffset != null ? dataOffset
            : trafCursor != null ? trafCursor : 0);
          trafCursor = (dataStart - base) + dataBytes;
          fragDataEnd = Math.max(fragDataEnd || 0, dataStart + dataBytes);
          fragTruns.push({
            trackId, descIndex, dataStart, sizes, defaultSize,
            count: counted, truncated: counted < count,
          });
          const acc = frag.get(trackId) || {
            units: 0, samples: 0, endUnits: 0, descSamples: new Map(), unmapped: 0,
          };
          acc.units += units;
          acc.samples += counted;
          if (descIndex >= 1) {
            acc.descSamples.set(descIndex, (acc.descSamples.get(descIndex) || 0) + counted);
          } else {
            acc.unmapped += counted;
          }
          if (baseDecode != null) acc.endUnits = Math.max(acc.endUnits, baseDecode + units);
          frag.set(trackId, acc);
        }
      }
      }
    }
  }
  for (const [trackId, acc] of frag) {
    const track = tracks.get(trackId)
      || (trackList.length === 1 ? trackList[0] : null);
    if (!track) continue;
    const units = Math.max(acc.units, acc.endUnits);
    if (units > 0 && track.timescale > 0) readings.push(units / track.timescale);
    track.fragSamples += acc.samples;
    track.fragUnmappedSamples += acc.unmapped;
    for (const [descIndex, samples] of acc.descSamples) {
      if (descIndex <= track.entries.length) {
        track.fragDescSamples[descIndex - 1] += samples;
      } else {
        // Past the stsd cap / no such entry: unknown, not unmapped
        // onto whichever inspected entries happen to exist.
        track.fragUnknownSamples += samples;
      }
    }
  }

  // Fragmented Opus samples: read actual TOC durations at the trun
  // sample locations. Unlocatable (no size, past EOF, truncated
  // trun table) or invalid-TOC samples distrust the short claim.
  // Inspection is capped cumulatively across truns (an entrySize-0
  // trun can declare billions of samples in a few bytes, and many
  // truns can re-point at the same bytes): samples past the cap,
  // past EOF, or with no size are charged arithmetically at the
  // 120-sample minimum and distrusted, never iterated.
  let fragOpusInspected = 0;
  const FRAG_OPUS_INSPECT_CAP = 5_000_000;
  for (const trun of fragTruns) {
    const track = tracks.get(trun.trackId)
      || (trackList.length === 1 ? trackList[0] : null);
    if (!track) continue;
    const opusCandidate = trun.descIndex >= 1
      ? track.entries[trun.descIndex - 1]?.codec === "Opus"
      : track.hasOpusEntry;
    if (!opusCandidate) continue;
    if (trun.truncated) track.opusDistrust = true;
    const uninspected = (n) => {
      if (n > 0) {
        track.opusDistrust = true;
        track.opusSamples += n * 120;
      }
    };
    if (!trun.sizes) {
      // Uniform default size: how many samples fit in the file at
      // the data offset is arithmetic, as is the remainder.
      const size = trun.defaultSize;
      const fit = size > 0 && trun.dataStart >= 0
        && trun.dataStart < buffer.length
        ? Math.floor((buffer.length - trun.dataStart) / size) : 0;
      const inspect = Math.min(trun.count, fit,
        Math.max(0, FRAG_OPUS_INSPECT_CAP - fragOpusInspected));
      let offset = trun.dataStart;
      for (let k = 0; k < inspect; k++) {
        const samples = opusPacketDurationSamples(buffer, offset, size);
        if (samples == null) {
          track.opusDistrust = true;
          track.opusSamples += 120;
        } else {
          track.opusSamples += samples;
        }
        offset += size;
      }
      fragOpusInspected += inspect;
      uninspected(trun.count - inspect);
      continue;
    }
    let offset = trun.dataStart;
    let k = 0;
    // Only materialised sizes are inspected one by one; samples
    // past the detail cap were never stored and are charged
    // arithmetically below, not iterated over holes.
    const inspectable = Math.min(trun.count, trun.sizes.length);
    for (; k < inspectable; k++) {
      if (fragOpusInspected >= FRAG_OPUS_INSPECT_CAP) break;
      fragOpusInspected += 1;
      const size = trun.sizes[k];
      if (!(size > 0) || offset < 0 || offset + size > buffer.length) {
        track.opusDistrust = true;
        track.opusSamples += 120;
      } else {
        const samples = opusPacketDurationSamples(buffer, offset, size);
        if (samples == null) {
          track.opusDistrust = true;
          track.opusSamples += 120;
        } else {
          track.opusSamples += samples;
        }
      }
      if (size > 0) offset += size;
    }
    uninspected(trun.count - k);
  }

  // Per-track floor + kind from mapped samples; unmapped samples are
  // charged to the strictest entry (largest per-sample floor, audio
  // kind), and to unknown when uninspected entries exist they could
  // map to. No samples at all is claim-only evidence.
  let distrustShort = trackList.length === 0 || duplicateMoov || duplicateSingleton
    || malformedTermination || outOfOrderTraf || trunDetailCapExceeded;
  let anyProvablyVideo = false;
  let anyAudio = false;
  let anyVideoClaim = false;
  let anyAvEvidence = false;
  for (const track of trackList) {
    const totalSamples = Math.max(track.sampleCount, track.fragSamples);
    const perEntry = track.entries.map((entry) => mp4PerSampleSec(entry, track.timescale));
    const unknownPerSample = mp4PerSampleSec(
      { codec: "xxxx", channels: 0, sampleRate: 0 }, track.timescale);
    const hasUnknown = track.unknownSamples > 0 || track.fragUnknownSamples > 0
      || track.ambiguousUnknown;
    // Loop maximum over the capped entry list, never a spread.
    let strictestSec = track.stsdTruncated || hasUnknown
      ? unknownPerSample.sec : 0;
    for (const p of perEntry) {
      if (p.sec > strictestSec) strictestSec = p.sec;
    }
    const floorFor = (descSamples, unmapped, unknownSamples) => {
      let floor = unknownSamples * unknownPerSample.sec;
      descSamples.forEach((samples, idx) => {
        if (samples > 0) floor += samples * (perEntry[idx]?.sec || 0);
      });
      if (unmapped > 0) floor += unmapped * strictestSec;
      return floor;
    };
    let ambiguousSec = track.ambiguousUnknown ? unknownPerSample.sec : 0;
    for (const idx of track.ambiguousIdx) {
      const sec = perEntry[idx]?.sec || 0;
      if (sec > ambiguousSec) ambiguousSec = sec;
    }
    const ambiguousFloor = track.ambiguousSamples * ambiguousSec;
    const floor = Math.max(
      floorFor(track.descSamples, track.unmappedSamples, track.unknownSamples)
        + ambiguousFloor,
      floorFor(track.fragDescSamples, track.fragUnmappedSamples, track.fragUnknownSamples),
    );
    if (floor > 0) readings.push(floor);
    if (track.opusSamples > 0) {
      // Actual TOC durations, not the 120-sample minimum.
      readings.push(track.opusSamples / 48000);
    }
    if (track.opusDistrust) distrustShort = true;

    const usedIdx = new Set();
    track.descSamples.forEach((s, idx) => { if (s > 0) usedIdx.add(idx); });
    track.fragDescSamples.forEach((s, idx) => { if (s > 0) usedIdx.add(idx); });
    track.ambiguousIdx.forEach((idx) => usedIdx.add(idx));
    const ambiguous = track.unmappedSamples > 0 || track.fragUnmappedSamples > 0
      || totalSamples === 0;
    if (ambiguous) track.entries.forEach((_, idx) => usedIdx.add(idx));
    // Used-entry classes as flags in one pass over the capped
    // index set, not a materialised list rescanned per question.
    let usedCount = 0;
    let usedAudio = false;
    let usedVideo = false;
    let usedUnknown = false;
    let usedOther = false;
    let usedUncomputable = false;
    for (const idx of usedIdx) {
      usedCount += 1;
      const cls = perEntry[idx]?.cls || "unknown";
      if (cls === "audio") usedAudio = true;
      else if (cls === "video") usedVideo = true;
      else if (cls === "other") usedOther = true;
      else usedUnknown = true;
      if (perEntry[idx]?.uncomputable) usedUncomputable = true;
    }
    if (hasUnknown
      || ((track.unmappedSamples > 0 || track.fragUnmappedSamples > 0)
        && track.stsdTruncated)) {
      usedCount += 1;
      usedUnknown = true;
    }
    if (totalSamples > 0 && (usedAudio || usedVideo)) {
      anyAvEvidence = true;
    }
    const provablyVideo = totalSamples > 0 && usedCount > 0
      && usedVideo && !usedAudio && !usedUnknown && !usedOther;
    if (provablyVideo) anyProvablyVideo = true;
    if (usedAudio || usedUnknown
      || track.hdlrKind === "audio") anyAudio = true;
    if (track.hdlrKind === "video" || usedVideo) anyVideoClaim = true;
    // Distrust is not gated on the handler claim: an unknown codec
    // under a meta/text handler, or a track with no entries at all,
    // is unproven content whatever the hdlr says. An empty
    // subtitle/metadata track beside proven AV content is the one
    // claim-only shape that does not distrust the file.
    const emptyOtherTrack = totalSamples === 0 && track.hdlrKind === "other"
      && !usedAudio && !usedVideo && !usedUnknown;
    if (!emptyOtherTrack && totalSamples === 0) distrustShort = true;
    if (usedUnknown) distrustShort = true;
    if (usedUncomputable) distrustShort = true;
    if ((ambiguous || track.duplicateAmbiguous) && usedVideo
      && (usedAudio || usedUnknown)) {
      distrustShort = true;
    }
    if (track.entries.length === 0) distrustShort = true;
  }
  if (!anyAvEvidence) {
    // Subtitle/metadata tracks only (or no tracks): nothing proves
    // what the bytes are, so the strictest kind governs.
    distrustShort = true;
    anyAudio = true;
  }

  const sec = readings.length ? maxOf(readings) : null;
  // Kind is proven by mapped samples: video only when a track's used
  // descriptions are all video; any audio/unknown content makes the
  // strictest (audio) ceiling govern an otherwise unproven file.
  const kind = anyProvablyVideo ? "video"
    : anyAudio || /^M4[ABP]/.test(brand) ? "audio"
    : anyVideoClaim ? "video" : null;
  return {
    durationSec: sec && Number.isFinite(sec) && sec > 0 ? sec : null,
    kind,
    distrustShort,
  };
}

/** Media kind the bytes claim: "audio", "video", or null when unknown. */
function sniffedKind(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  const magic4 = buffer.toString("ascii", 0, 4);
  if (magic4 === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE") return "audio";
  if (magic4 === "fLaC" || magic4 === "OggS") return "audio";
  if (magic4 === "FORM" && ["AIFF", "AIFC"].includes(buffer.toString("ascii", 8, 12))) return "audio";
  if (buffer.toString("ascii", 0, 3) === "ID3"
    || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return "audio"; // MPEG audio / ADTS sync
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    // EBML: track types decide; no readable tracks means the
    // strictest (audio) ceiling, never the declared label's word.
    return ebmlProbe(buffer)?.kind || "audio";
  }
  return mp4Probe(buffer)?.kind || null;
}

/**
 * Ceiling bitrate for this cut: the strictest of the declared
 * mediaType, the declared mime kind, and the sniffed container kind.
 * A video label on audio bytes (or the reverse) never widens it.
 */
function previewCeilingBps(buffer, mediaDTU) {
  const claims = [];
  const declared = PREVIEW_CEILING_BPS[mediaDTU?.mediaType];
  if (declared) claims.push(declared);
  const mime = String(mediaDTU?.mimeType || "").toLowerCase();
  if (mime.startsWith("audio/")) claims.push(PREVIEW_CEILING_BPS.audio);
  else if (mime.startsWith("video/")) claims.push(PREVIEW_CEILING_BPS.video);
  const sniffed = sniffedKind(buffer);
  if (sniffed) claims.push(PREVIEW_CEILING_BPS[sniffed]);
  let ceiling = Infinity;
  for (const claim of claims) if (claim < ceiling) ceiling = claim;
  return Number.isFinite(ceiling) ? ceiling : 1_000_000;
}

function previewCeilingBytes(seconds, buffer, mediaDTU) {
  return Math.ceil((seconds * previewCeilingBps(buffer, mediaDTU)) / 8);
}

// Fallback when neither the container nor the DTU gives a duration: a byte
// estimate from a bitrate deliberately set LOW so the estimate errs toward a
// SHORTER preview than the window, never a longer one (128 kbps audio,
// 1 Mbps video), at the strictest media-kind claim.
const FALLBACK_BITRATE_BPS = { audio: 128_000, video: 1_000_000 };
function fallbackPreviewBytes(seconds, buffer, mediaDTU) {
  const ceilingBps = previewCeilingBps(buffer, mediaDTU);
  const bps = ceilingBps <= PREVIEW_CEILING_BPS.audio
    ? FALLBACK_BITRATE_BPS.audio : FALLBACK_BITRATE_BPS.video;
  return Math.ceil((seconds * Math.min(bps, ceilingBps)) / 8);
}

// Unproven duration — no duration at all, or a recognised container
// whose short claim has no byte/sample evidence behind it (unknown
// codec, FLAC total with no frames, AIFF with no SSND, Ogg serial
// with no identification, claim-only MP4/WebM headers): the fallback
// byte estimate binds, scaled to the claimed duration when the claim
// is shorter than the window (bytes beyond the claim at the fallback
// rate are unexplained by it). A stored duration derived from the
// same claim, and a declared bitrate, never widen this bound — and
// the bound is a real byte cap, never a len-1 token off a whole file.
function unprovenPreviewBytes(seconds, claimedSec, buffer, mediaDTU) {
  const effective = claimedSec > 0 ? Math.min(seconds, claimedSec) : seconds;
  return fallbackPreviewBytes(effective, buffer, mediaDTU);
}

/**
 * Duration evidence from the bytes themselves: WAV layout, frame
 * scans (MPEG/ADTS/FLAC), SSND bytes, validated Ogg granules, EBML
 * blocks, MP4 sample counts. The longest reading wins.
 * `distrustShort` marks recognised-but-unproven evidence; a stored
 * duration is not independent corroboration of it.
 */
function probedEvidence(buffer, mediaDTU) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { durationSec: null, distrustShort: false, recognized: false };
  }
  const readings = [];
  let distrustShort = false;
  let recognized = false;
  const wav = readWavLayout(buffer);
  if (wav) {
    readings.push(wav.dataSize / wav.fmt.byteRate);
    recognized = true;
  }
  try {
    const evidence = probeAudioEvidence(buffer);
    if (evidence) {
      recognized = true;
      if (evidence.durationSec > 0) readings.push(evidence.durationSec);
      if (evidence.distrustShort) distrustShort = true;
    }
  } catch { /* unreadable header: fall through */ }
  const mp4 = mp4Probe(buffer);
  if (mp4) {
    recognized = true;
    if (mp4.durationSec > 0) readings.push(mp4.durationSec);
    if (mp4.distrustShort) distrustShort = true;
  }
  // A valid WAV layout is handled by its exact branch; the audio
  // evidence for the same bytes agrees and must not distrust it.
  if (wav) distrustShort = false;
  return {
    durationSec: readings.length ? maxOf(readings) : null,
    distrustShort,
    recognized,
  };
}

export function probedDurationSec(buffer, mediaDTU) {
  return probedEvidence(buffer, mediaDTU).durationSec;
}

/**
 * Bytes a non-licensee may receive. Null when the preview window can't be
 * cut — callers must deny the stream rather than fall back to the full file.
 */
export function slicePreviewWindow(buffer, mediaDTU, { ceilingBytes = null } = {}) {
  const startSec = Math.max(0, Number(mediaDTU?.previewStart) || 0);
  const previewSec = Math.max(0, Number(mediaDTU?.previewDuration) || 0);
  if (!(previewSec > 0) || !buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) return null;

  const wav = readWavLayout(buffer);
  if (wav) {
    const { fmt, dataOffset, dataSize, block } = wav;
    // Cross-check the header against the stored duration: a consistent
    // fmt lie (192 kHz stereo 32-bit over speech-rate samples) claims
    // the file is far shorter than the stored duration says, so the
    // effective byte rate is dataSize over the LONGER duration. The
    // byte ceiling binds the priced window exactly as it binds the
    // signed-out cap — an exact WAV cut is not exempt.
    const storedSec = Number(mediaDTU?.duration) || 0;
    const headerSec = dataSize / fmt.byteRate;
    const totalSec = Math.max(headerSec, storedSec);
    const effectiveRate = totalSec > 0 ? dataSize / totalSec : fmt.byteRate;
    const startByte = Math.floor((startSec * effectiveRate) / block) * block;
    let take = Math.floor((previewSec * effectiveRate) / block) * block;
    const ceiling = Math.min(
      ceilingBytes ?? Number.POSITIVE_INFINITY,
      previewCeilingBytes(previewSec, buffer, mediaDTU),
    );
    take = Math.min(take, Math.floor(Math.max(0, ceiling - 44) / block) * block);
    if (!(storedSec > 0) && headerSec <= previewSec) {
      // No stored duration to cross-check a short header claim: the
      // fallback byte estimate binds, scaled to the claimed length.
      take = Math.min(take, Math.floor(Math.max(0,
        unprovenPreviewBytes(previewSec, headerSec, buffer, mediaDTU) - 44) / block) * block);
    }
    if (startByte >= dataSize || take <= 0) return null;
    const samples = buffer.subarray(dataOffset + startByte, dataOffset + Math.min(dataSize, startByte + take));
    if (samples.length === 0) return null;
    const preview = buildPcmWav(fmt, samples);
    // A rebuilt header can be a few bytes larger than a tiny source. Never
    // return more sample payload than the preview window asked for, and
    // never the whole file on a header claim alone (no stored duration).
    if (storedSec > 0 && ceilingBytes == null && preview.length >= buffer.length && samples.length >= dataSize) {
      return buffer.subarray(0, buffer.length);
    }
    return preview;
  }

  // The longest duration reading wins: a stored duration longer than
  // the header's (or the reverse) shrinks the byte fraction either way.
  // But stored is not corroboration: unproven evidence (unknown
  // codec, claim-only headers) is bounded by the fallback estimate
  // however short the stored claim is.
  const storedSec = Number(mediaDTU?.duration) || 0;
  const evidence = probedEvidence(buffer, mediaDTU);
  const totalSec = Math.max(evidence.durationSec || 0, storedSec);
  if (!(totalSec > 0)) return null;
  const start = Math.min(buffer.length, Math.floor(buffer.length * (startSec / totalSec)));
  let end = Math.min(buffer.length, Math.ceil(buffer.length * ((startSec + previewSec) / totalSec)));
  end = Math.min(end, start + previewCeilingBytes(previewSec, buffer, mediaDTU));
  if (evidence.distrustShort) {
    end = Math.min(end, start + unprovenPreviewBytes(previewSec, Math.max(0, totalSec - startSec), buffer, mediaDTU));
  } else if (!(storedSec > 0) && totalSec <= startSec + previewSec) {
    // Short claim with no stored duration to cross-check it: the
    // fallback byte estimate binds, scaled to the claimed length.
    end = Math.min(end, start + unprovenPreviewBytes(
      previewSec, Math.max(0, totalSec - startSec), buffer, mediaDTU));
  }
  if (end <= start) return null;
  return buffer.subarray(start, end);
}

/** Signed-out visitors hear this many seconds of a public track/video. */
export const ANON_PREVIEW_SECONDS = Number(process.env.CONCORD_ANON_PREVIEW_SECONDS) || 30;

/**
 * The first ANON_PREVIEW_SECONDS of `buffer`, cut server-side. The cut
 * uses the longest duration reading (byte/sample evidence cross-checked,
 * stored duration), and EVERY answer — whole-file "short" ones
 * included — sits under the byte ceiling for the preview length at
 * the strictest media-kind claim. Unproven or absent duration
 * evidence is bounded by the fallback byte estimate regardless of
 * declared bitrate or a short stored claim. Returns { buffer, method }.
 */
export function sliceAnonymousPreview(buffer, mediaDTU, seconds = ANON_PREVIEW_SECONDS) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { buffer, method: "empty", truncated: false };
  const ceiling = previewCeilingBytes(seconds, buffer, mediaDTU);
  const storedSec = Number(mediaDTU?.duration) || 0;
  const wav = readWavLayout(buffer);
  if (wav) {
    const clipped = slicePreviewWindow(
      buffer,
      { ...mediaDTU, previewStart: 0, previewDuration: seconds },
      { ceilingBytes: ceiling },
    );
    if (clipped) {
      // Rebuilt header is 44 bytes; sample payload is the rest. A short WAV
      // with extra chunks can shrink in bytes while keeping every sample,
      // so truncation is judged on samples taken, never byte length. When
      // the whole original file is returned unchanged, every sample is kept.
      if (clipped === buffer) return { buffer: clipped, method: "wav-exact", truncated: false };
      const samples = Math.max(0, clipped.length - 44);
      return { buffer: clipped, method: "wav-exact", truncated: samples < wav.dataSize };
    }
    let bytes = Math.min(buffer.length, ceiling);
    if (!(storedSec > 0)) bytes = Math.min(bytes, fallbackPreviewBytes(seconds, buffer, mediaDTU));
    const cut = buffer.subarray(0, Math.max(0, bytes));
    return { buffer: cut, method: "wav-exact", truncated: cut.length < buffer.length };
  }
  const evidence = probedEvidence(buffer, mediaDTU);
  const probedSec = evidence.durationSec || 0;
  const totalSec = Math.max(probedSec, storedSec);
  let bytes;
  let method;
  if (totalSec > 0) {
    method = probedSec >= storedSec ? "header" : "duration";
    // The whole file only when a stored duration and corroborated
    // byte/sample evidence both say the file fits the window. A
    // stored value derived from the same short claim corroborates
    // nothing on its own.
    if (!evidence.distrustShort && storedSec > 0 && totalSec <= seconds && buffer.length <= ceiling) {
      return { buffer, method: `${method}-short`, truncated: false };
    }
    bytes = totalSec <= seconds ? ceiling : Math.ceil(buffer.length * (seconds / totalSec));
    if (evidence.distrustShort) {
      bytes = Math.min(bytes, unprovenPreviewBytes(seconds, totalSec, buffer, mediaDTU));
    } else if (!(storedSec > 0) && totalSec <= seconds) {
      bytes = Math.min(bytes, unprovenPreviewBytes(seconds, totalSec, buffer, mediaDTU));
    }
  } else {
    // No duration evidence at all: the fallback binds regardless of
    // the declared bitrate (a declared value can only shrink the
    // bound, never raise it past the fallback estimate).
    const declared = Number(mediaDTU?.bitrate) || 0;
    bytes = fallbackPreviewBytes(seconds, buffer, mediaDTU);
    if (declared > 0) bytes = Math.min(bytes, Math.ceil((seconds * declared) / 8));
    method = "fallback-bitrate";
  }
  bytes = Math.min(bytes, ceiling);
  const cut = buffer.subarray(0, Math.min(buffer.length, Math.max(0, bytes)));
  return { buffer: cut, method, truncated: cut.length < buffer.length };
}

export function resolvePlaybackBuffer(buffer, mediaDTU, viewerId, STATE) {
  if (!pricedCreateOrCommercial(mediaDTU) || viewerMayStreamFull(STATE, mediaDTU, viewerId)) {
    return { ok: true, buffer, preview: false };
  }
  const preview = slicePreviewWindow(buffer, mediaDTU);
  if (!preview || preview.length === 0) {
    return { ok: false, status: 403, error: "license_required" };
  }
  return { ok: true, buffer: preview, preview: true };
}

function parseByteRange(header, total) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(String(header || "").trim());
  if (!m || total <= 0) return { error: true };
  const startStr = m[1];
  const endStr = m[2];
  if (startStr === "" && endStr === "") return { error: true };
  if (startStr === "") {
    const suffix = parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { error: true };
    const len = Math.min(suffix, total);
    return { start: total - len, end: total - 1 };
  }
  const start = parseInt(startStr, 10);
  const end = endStr === "" ? total - 1 : parseInt(endStr, 10);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: true };
  if (start < 0 || start >= total || end < start) return { error: true };
  return { start, end: Math.min(end, total - 1) };
}

/**
 * Send `buffer` with Range support. `buffer` is already the bytes this
 * viewer is allowed to see (full file or preview). Ranges past that window
 * are 416 — they are never satisfied from a larger original.
 */
export function sendRangedBuffer(res, buffer, contentType, rangeHeader, {
  privateCache = false,
  cacheControl = null,
  etag = null,
  ifNoneMatch = null,
  ifRange = null,
} = {}) {
  const total = buffer.length;
  // Shared caching, where a caller allows it at all, is minutes — never
  // a day: a privacy or price change must take effect promptly.
  const cache = cacheControl || (privateCache ? "private, no-store" : "public, max-age=300, s-maxage=300");
  const vary = privateCache || /private|no-store/.test(cache) ? { Vary: "Authorization, Cookie" } : {};
  const type = contentType || "application/octet-stream";
  // Conditional request against the exact bytes being served. Only a
  // caller that supplied an ETag for these bytes gets a 304; private
  // responses never carry one from the media route.
  if (etag && ifNoneMatch) {
    const candidates = String(ifNoneMatch).split(",").map((v) => v.trim().replace(/^W\//, ""));
    if (candidates.includes("*") || candidates.includes(etag)) {
      res.status(304);
      res.set({ "Cache-Control": cache, ETag: etag, "Accept-Ranges": "bytes" });
      return res.end();
    }
  }
  // If-Range: a range is only honoured against the version the client
  // already holds; a stale validator gets the full current body (200).
  const effectiveRange = rangeHeader && (!ifRange || !etag || String(ifRange).trim() === etag)
    ? rangeHeader
    : null;
  if (effectiveRange) {
    const rangeHeader = effectiveRange;
    const parsed = parseByteRange(rangeHeader, total);
    if (parsed.error) {
      res.status(416);
      res.set({
        "Content-Range": `bytes */${total}`,
        "Accept-Ranges": "bytes",
        // Range errors are never shared-cacheable, even on a public route.
        "Cache-Control": "private, no-store",
        Vary: "Authorization, Cookie",
      });
      return res.json({ ok: false, error: "range_not_satisfiable" });
    }
    const chunk = buffer.subarray(parsed.start, parsed.end + 1);
    res.status(206);
    res.set({
      "Content-Range": `bytes ${parsed.start}-${parsed.end}/${total}`,
      "Accept-Ranges": "bytes",
      "Content-Length": String(chunk.length),
      "Content-Type": type,
      "Cache-Control": cache,
      ...vary,
      ...(etag ? { ETag: etag } : {}),
    });
    return res.end(chunk);
  }
  res.status(200);
  res.set({
    "Content-Type": type,
    "Content-Length": String(total),
    "Accept-Ranges": "bytes",
    "Cache-Control": cache,
    ...vary,
    ...(etag ? { ETag: etag } : {}),
  });
  return res.end(buffer);
}
