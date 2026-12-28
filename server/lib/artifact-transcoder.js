import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import logger from '../logger.js';

const execFileAsync = promisify(execFile);

/**
 * Check whether ffmpeg is available on PATH.
 * @returns {Promise<boolean>}
 */
export async function isTranscodingAvailable() {
  try {
    await execFileAsync('ffmpeg', ['-version']);
    return true;
  } catch {
    return false;
  }
}

/**
 * Run ffprobe on a file and return parsed metadata.
 * @param {string} filePath
 * @returns {Promise<object|null>} { duration, codec, width, height, bitrate }
 */
async function probeMedia(filePath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);

    const data = JSON.parse(stdout);
    const videoStream = (data.streams || []).find((s) => s.codec_type === 'video');
    const audioStream = (data.streams || []).find((s) => s.codec_type === 'audio');
    const format = data.format || {};

    // Loop maximum: a crafted file can carry arbitrarily many
    // streams in ffprobe's JSON, and a spread maximum over them
    // overflows the argument stack.
    let duration = null;
    const noteDuration = (d) => {
      const n = parseFloat(d);
      if (Number.isFinite(n) && n > 0 && (duration == null || n > duration)) {
        duration = n;
      }
    };
    noteDuration(format.duration);
    for (const st of data.streams || []) noteDuration(st.duration);
    return {
      duration,
      codec: videoStream?.codec_name || audioStream?.codec_name || null,
      width: videoStream?.width || null,
      height: videoStream?.height || null,
      bitrate: format.bit_rate ? parseInt(format.bit_rate, 10) : null,
    };
  } catch (err) {
    logger.error('probeMedia failed', { filePath, error: err.message });
    return null;
  }
}

// Header version bits (0 = MPEG 2.5, 2 = MPEG 2, 3 = MPEG 1) to sample rates.
const MP3_SAMPLE_RATES = { 0: [11025, 12000, 8000], 2: [22050, 24000, 16000], 3: [44100, 48000, 32000] };
// Bitrate tables by layer bits (3 = I, 2 = II, 1 = III).
const MPEG1_BITRATES = {
  3: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
  2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
};
const MPEG2_BITRATES = {
  3: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
  1: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
};

/**
 * Duration evidence from the audio bytes themselves.
 * WAV is exact once its fmt fields agree with each other and are
 * plausible. MPEG audio (Layers I/II/III) and ADTS sum every frame's
 * sample duration (MP3 cross-checked against Xing/VBRI). FLAC sums
 * frame-header block sizes and distrusts a STREAMINFO total with no
 * frames behind it (total=0 included). AIFF cross-checks COMM frames
 * against SSND bytes. Ogg takes the max granule per serial over
 * CRC-validated pages, distrusting sequence gaps/restarts,
 * identification headers that are not the first packet, and data
 * payload no granule accounts for (trailing pages, or a data-bearing
 * serial whose max granule is 0) — legit header packets exempt.
 * WebM/Matroska reads the first segment-level Info only,
 * sanity-checks its scale (zero included), distrusts a second root
 * Segment (first stands), and floors duration on block/frame
 * counts. `distrustShort` marks a recognised container whose short
 * duration claim is not corroborated by byte/sample evidence — a
 * stored duration derived from that same claim is not independent
 * corroboration, so preview cuts fall back instead of serving whole.
 * Returns null when the bytes aren't a format we can recognise —
 * never a size-based guess, and never the declared mime's word.
 * @param {Buffer} buffer
 * @returns {{durationSec: number|null, distrustShort: boolean, recognized: boolean}|null}
 */
export function probeAudioEvidence(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // The bytes decide the format, not the declared mime: a file labelled
  // video/mp4 (or audio/wav) whose bytes are MP3 frames is probed as MP3.
  const magic4 = buffer.toString('ascii', 0, 4);
  if (magic4 === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') {
    const durationSec = wavDurationSec(buffer);
    return { durationSec, distrustShort: durationSec == null, recognized: true };
  }
  if (magic4 === 'fLaC') return flacEvidence(buffer);
  if (magic4 === 'FORM' && ['AIFF', 'AIFC'].includes(buffer.toString('ascii', 8, 12))) {
    return aiffEvidence(buffer);
  }
  if (magic4 === 'OggS') return oggEvidence(buffer);
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    const probe = ebmlProbe(buffer);
    return {
      durationSec: probe?.durationSec ?? null,
      distrustShort: probe ? probe.distrustShort : true,
      recognized: true,
    };
  }
  const scanned = mp3DurationSec(buffer) ?? adtsDurationSec(buffer);
  if (scanned > 0) return { durationSec: scanned, distrustShort: false, recognized: true };
  if (buffer.toString('ascii', 0, 3) === 'ID3'
    || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) {
    // Sync/ID3 magic but no readable frames: unproven for preview
    // cuts, but not a recognised container — a declared duration may
    // still be stored as metadata, it just cannot corroborate a
    // short claim against the distrust bound.
    return { durationSec: null, distrustShort: true, recognized: false };
  }
  return null;
}

export function durationFromAudioBuffer(buffer, mimeType) {
  return probeAudioEvidence(buffer)?.durationSec ?? null;
}

function wavDurationSec(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let fmt = null;
  let dataStart = -1;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === 'fmt ' && start + 16 <= buf.length) {
      fmt = {
        channels: buf.readUInt16LE(start + 2),
        sampleRate: buf.readUInt32LE(start + 4),
        byteRate: buf.readUInt32LE(start + 8),
        blockAlign: buf.readUInt16LE(start + 12),
        bits: buf.readUInt16LE(start + 14),
      };
    } else if (id === 'data') {
      dataStart = start;
      break;
    }
    const next = start + size + (size % 2);
    if (next <= offset) break;
    offset = next;
  }
  if (!fmt || dataStart < 0) return null;
  // byteRate/blockAlign are claims that must agree with the derived
  // frame size (channels x bytes-per-sample) and rate
  // (sampleRate x blockAlign). A header that disagrees is lying about
  // its duration and is rejected, never trusted at face value.
  const derivedBlock = fmt.channels * Math.ceil(fmt.bits / 8);
  // Plausibility, not just consistency: a header can agree with itself
  // at 768 kHz / 64 channels / 64 bits and still be a lie that makes a
  // long file claim to be seconds long. Real PCM WAV lives inside
  // these bounds; outside them the layout is rejected and the caller
  // falls back to stored duration under the byte ceiling.
  if (!(fmt.channels >= 1 && fmt.channels <= 8)) return null;
  if (!(fmt.sampleRate >= 8000 && fmt.sampleRate <= 384000)) return null;
  if (![8, 16, 24, 32].includes(fmt.bits)) return null;
  if (fmt.blockAlign !== derivedBlock) return null;
  if (fmt.byteRate !== fmt.sampleRate * fmt.blockAlign) return null;
  // Every byte after the data chunk header is sample payload a preview
  // cut could hand out, whatever the chunk size field claims.
  const dataBytes = buf.length - dataStart;
  if (!(dataBytes > 0)) return null;
  const sec = dataBytes / fmt.byteRate;
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

/** One MPEG audio frame header at `i`, or null. Layers I, II, and III. */
function mp3FrameAt(buf, i) {
  if (i + 4 > buf.length || buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) return null;
  const version = (buf[i + 1] >> 3) & 0x3;
  const layer = (buf[i + 1] >> 1) & 0x3;
  const brIndex = (buf[i + 2] >> 4) & 0xf;
  const rateIndex = (buf[i + 2] >> 2) & 0x3;
  if (version === 1 || layer === 0 || brIndex === 0 || brIndex === 15 || rateIndex === 3) return null;
  const table = version === 3 ? MPEG1_BITRATES[layer] : MPEG2_BITRATES[layer];
  const bitrateKbps = table[brIndex];
  const rate = MP3_SAMPLE_RATES[version]?.[rateIndex];
  if (!bitrateKbps || !rate) return null;
  const padding = (buf[i + 2] >> 1) & 0x1;
  let frameLen;
  let samples;
  if (layer === 3) { // Layer I: 384 samples, 4-byte slots
    frameLen = (Math.floor((12 * bitrateKbps * 1000) / rate) + padding) * 4;
    samples = 384;
  } else if (layer === 2) { // Layer II: 1152 samples at every version
    frameLen = Math.floor((144 * bitrateKbps * 1000) / rate) + padding;
    samples = 1152;
  } else { // Layer III
    frameLen = Math.floor(((version === 3 ? 144 : 72) * bitrateKbps * 1000) / rate) + padding;
    samples = version === 3 ? 1152 : 576;
  }
  if (frameLen < 24) return null;
  return {
    version, layer, bitrateKbps, rate, frameLen, samples,
    mono: (buf[i + 3] >> 6) === 3,
    minBitrateKbps: table[1],
  };
}

/** Xing/Info/VBRI frame-count duration from the first frame, or null. */
function mp3XingDurationSec(buf, frameStart, frame) {
  const sideInfo = frame.version === 3 ? (frame.mono ? 17 : 32) : (frame.mono ? 9 : 17);
  for (const at of [frameStart + 4 + sideInfo, frameStart + 36]) {
    if (at + 16 > buf.length) continue;
    const tag = buf.toString('ascii', at, at + 4);
    if (tag === 'Xing' || tag === 'Info') {
      const flags = buf.readUInt32BE(at + 4);
      if (flags & 1) {
        const frames = buf.readUInt32BE(at + 8);
        if (frames > 0) return (frames * frame.samples) / frame.rate;
      }
      return null;
    }
    if (tag === 'VBRI') {
      const frames = buf.readUInt32BE(at + 14);
      if (frames > 0) return (frames * frame.samples) / frame.rate;
      return null;
    }
  }
  return null;
}

function mp3DurationSec(buf) {
  let i = 0;
  if (buf.toString('ascii', 0, 3) === 'ID3' && buf.length > 10) {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    i = 10 + size + ((buf[5] & 0x10) ? 10 : 0); // v2.4 footer flag
  }
  // Find the first real frame: 0xFF 0xEx also turns up in tag art and
  // arbitrary data, so a candidate must be followed by another frame
  // exactly one frame length later (or run to the end of the file).
  const searchLimit = Math.min(buf.length - 4, i + 8192);
  let first = null;
  for (; i < searchLimit; i++) {
    const frame = mp3FrameAt(buf, i);
    if (!frame) continue;
    const next = i + frame.frameLen;
    if (next + 4 <= buf.length) {
      const following = mp3FrameAt(buf, next);
      if (!following || following.version !== frame.version || following.layer !== frame.layer
        || following.rate !== frame.rate) continue;
    }
    first = frame;
    break;
  }
  if (!first) return null;

  // Scan every frame and sum sample durations. The first frame's
  // bitrate says nothing about the rest of a VBR file — a 320 kbps
  // opener over 32 kbps frames would understate the length tenfold.
  let pos = i;
  let frames = 0;
  let totalSamples = 0;
  let minBitrateKbps = first.minBitrateKbps;
  while (pos + 4 <= buf.length && frames < 5_000_000) {
    const frame = mp3FrameAt(buf, pos);
    if (!frame || frame.version !== first.version || frame.layer !== first.layer || frame.rate !== first.rate
      || pos + frame.frameLen > buf.length) break;
    totalSamples += frame.samples;
    frames += 1;
    pos += frame.frameLen;
  }
  if (frames === 0) return null;
  let sec = totalSamples / first.rate;
  // Bytes the scan could not account for (unparseable frames, a large
  // trailer) are charged at the lowest bitrate this MPEG version
  // allows — the longest duration they could represent. A small tag
  // trailer (ID3v1/APETag footer) is not audio.
  const trailing = buf.length - pos;
  if (trailing > 512) sec += (trailing * 8) / (minBitrateKbps * 1000);
  // A Xing/Info/VBRI frame count that claims MORE than the scan is an
  // upper bound worth honouring (it only shrinks previews); one that
  // claims less never overrides the frames actually present.
  const xing = first.layer === 1 ? mp3XingDurationSec(buf, i, first) : null;
  if (xing > sec) sec = xing;
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}


/**
 * FLAC: STREAMINFO total samples is a claim. Frame headers are the
 * evidence — each carries its block size (samples) and a coded frame
 * or sample number, protected by a header CRC-8. Duration is the
 * longest of the total claim and the frame-evidence floor; a total
 * with no readable frames behind it (including total=0, the
 * "unknown" spelling) is distrusted, so neither the declared nor a
 * stored duration derived from it can corroborate a short claim.
 */
const FLAC_RATE_CODES = [88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000];
const FLAC_BPS_CODES = { 1: 8, 2: 12, 4: 16, 5: 20, 6: 24 };
function flacCrc8(buf, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc & 0x80) ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}
/** FLAC UTF-8 coded number at `at`: { value, len } or null. */
function flacCodedNumber(buf, at) {
  if (at >= buf.length) return null;
  const first = buf[at];
  if (first < 0x80) return { value: first, len: 1 };
  let ones = 0;
  while (ones < 8 && (first & (0x80 >> ones))) ones += 1;
  if (ones < 2 || ones > 7 || at + ones > buf.length) return null;
  let value = first & (0xff >> (ones + 1));
  for (let k = 1; k < ones; k++) {
    const cont = buf[at + k];
    if ((cont & 0xc0) !== 0x80) return null;
    value = value * 64 + (cont & 0x3f);
  }
  return { value, len: ones };
}
/** One FLAC frame header at `i` consistent with STREAMINFO, or null. */
function flacFrameAt(buf, i, stream) {
  if (i + 6 > buf.length || buf[i] !== 0xff || (buf[i + 1] & 0xfe) !== 0xf8) return null;
  const variable = buf[i + 1] & 0x01;
  const blockCode = buf[i + 2] >> 4;
  const rateCode = buf[i + 2] & 0x0f;
  const channelAssign = buf[i + 3] >> 4;
  const bpsCode = (buf[i + 3] >> 1) & 0x07;
  if (blockCode === 0 || rateCode === 15 || (buf[i + 3] & 0x01)) return null;
  const channels = channelAssign <= 7 ? channelAssign + 1
    : channelAssign <= 10 ? 2 : 0;
  if (!channels || channels !== stream.channels) return null;
  if (bpsCode !== 0 && FLAC_BPS_CODES[bpsCode] !== stream.bits) return null;
  const coded = flacCodedNumber(buf, i + 4);
  if (!coded) return null;
  let at = i + 4 + coded.len;
  let blockSamples;
  if (blockCode === 1) blockSamples = 192;
  else if (blockCode <= 5) blockSamples = 576 << (blockCode - 2);
  else if (blockCode === 6) {
    if (at + 1 > buf.length) return null;
    blockSamples = buf[at] + 1; at += 1;
  } else if (blockCode === 7) {
    if (at + 2 > buf.length) return null;
    blockSamples = buf.readUInt16BE(at) + 1; at += 2;
  } else blockSamples = 256 << (blockCode - 8);
  let rate = stream.rate;
  if (rateCode >= 1 && rateCode <= 11) rate = FLAC_RATE_CODES[rateCode - 1];
  else if (rateCode === 12) {
    if (at + 1 > buf.length) return null;
    rate = buf[at] * 1000; at += 1;
  } else if (rateCode === 13) {
    if (at + 2 > buf.length) return null;
    rate = buf.readUInt16BE(at); at += 2;
  } else if (rateCode === 14) {
    if (at + 2 > buf.length) return null;
    rate = buf.readUInt16BE(at) * 10; at += 2;
  }
  if (!(rate >= 8000 && rate <= 192000)) return null;
  if (at + 1 > buf.length || flacCrc8(buf, i, at) !== buf[at]) return null;
  return { variable, blockSamples, coded: coded.value, rate, headerEnd: at + 1 };
}
function flacEvidence(buf) {
  const unproven = { durationSec: null, distrustShort: true, recognized: true };
  // fLaC, then metadata blocks; the first must be STREAMINFO (34 bytes).
  if (buf.length < 8 + 34 || (buf[4] & 0x7f) !== 0) return unproven;
  const blockLen = (buf[5] << 16) | (buf[6] << 8) | buf[7];
  if (blockLen < 34) return unproven;
  const si = 8;
  const rate = (buf[si + 10] << 12) | (buf[si + 11] << 4) | (buf[si + 12] >> 4);
  const channels = ((buf[si + 12] >> 1) & 0x7) + 1;
  const bits = (((buf[si + 12] & 0x1) << 4) | (buf[si + 13] >> 4)) + 1;
  const total = (buf[si + 13] & 0x0f) * 2 ** 32 + buf.readUInt32BE(si + 14);
  if (!(rate >= 8000 && rate <= 192000) || channels > 8 || bits < 4 || bits > 32) return unproven;
  const stream = { rate, channels, bits };
  // Skip metadata blocks to the first frame. A metadata chain that
  // runs past EOF is a lie; fall back to scanning after STREAMINFO.
  let framesStart = 42;
  {
    let at = 4;
    let sane = true;
    for (let blocks = 0; blocks < 128; blocks++) {
      if (at + 4 > buf.length) { sane = false; break; }
      const last = buf[at] & 0x80;
      const len = (buf[at + 1] << 16) | (buf[at + 2] << 8) | buf[at + 3];
      at += 4 + len;
      if (at > buf.length) { sane = false; break; }
      if (last) break;
      if (blocks === 127) sane = false;
    }
    if (sane && at <= buf.length) framesStart = at;
  }
  const scanFrames = (from) => {
    let frames = 0;
    let sumSamples = 0;
    let codedEndSamples = 0;
    let minRate = rate;
    let expectedCoded = null;
    let lastHeaderAt = -16;
    for (let i = from; i + 6 <= buf.length && frames < 5_000_000; i++) {
      if (buf[i] !== 0xff || (buf[i + 1] & 0xfe) !== 0xf8) continue;
      const frame = flacFrameAt(buf, i, stream);
      if (!frame || i - lastHeaderAt < 8) continue;
      // Coded numbers run forward: a candidate behind the expected
      // number is a sync pattern inside compressed data, not a frame.
      if (expectedCoded != null && frame.coded < expectedCoded) continue;
      frames += 1;
      sumSamples += frame.blockSamples;
      codedEndSamples = Math.max(codedEndSamples, frame.variable
        ? frame.coded + frame.blockSamples
        : (frame.coded + 1) * frame.blockSamples);
      minRate = Math.min(minRate, frame.rate);
      expectedCoded = frame.variable
        ? frame.coded + frame.blockSamples
        : frame.coded + 1;
      lastHeaderAt = i;
      i = frame.headerEnd - 1;
    }
    return { frames, samples: Math.max(sumSamples, codedEndSamples), minRate };
  };
  let evidence = scanFrames(framesStart);
  if (evidence.frames === 0 && framesStart > 42) evidence = scanFrames(42);
  const readings = [];
  if (total > 0) readings.push(total / rate);
  if (evidence.frames > 0) readings.push(evidence.samples / evidence.minRate);
  return {
    durationSec: readings.length ? maxOf(readings) : null,
    // No frames behind the total (or total=0): claim only.
    distrustShort: evidence.frames === 0,
    recognized: true,
  };
}

/**
 * AIFF/AIFC: COMM frame count cross-checked against SSND bytes.
 * COMM alone is a claim — the samples actually present in SSND
 * (declared size, and every byte after its header a cut could hand
 * out) floor the frame count. No SSND, or AIFC compression whose
 * byte math is not PCM, leaves the claim unproven.
 */
function aiffEvidence(buf) {
  const unproven = { durationSec: null, distrustShort: true, recognized: true };
  const form = buf.toString('ascii', 8, 12);
  let comm = null;
  let commFramesClaim = 0;
  let ssndBytes = 0;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32BE(offset + 4);
    const start = offset + 8;
    if (id === 'COMM' && size >= 18 && start + 18 <= buf.length) {
      const channels = buf.readUInt16BE(start);
      const frames = buf.readUInt32BE(start + 2);
      const bits = buf.readUInt16BE(start + 6);
      // IEEE 754 80-bit extended: sign+exponent (15 bits), 64-bit mantissa.
      const exponent = ((buf[start + 8] & 0x7f) << 8) | buf[start + 9];
      const mantissaHi = buf.readUInt32BE(start + 10);
      const rate = exponent === 0 || (buf[start + 8] & 0x80)
        ? 0 : (mantissaHi / 2 ** 31) * 2 ** (exponent - 16383);
      const compression = form === 'AIFC' && size >= 22 && start + 22 <= buf.length
        ? buf.toString('ascii', start + 18, start + 22) : 'NONE';
      if (!comm) comm = { channels, bits, rate, compression };
      commFramesClaim = Math.max(commFramesClaim, frames);
    } else if (id === 'SSND' && size >= 8 && start + 8 <= buf.length) {
      const dataOffset = buf.readUInt32BE(start);
      const dataStart = Math.min(buf.length, start + 8 + dataOffset);
      const declared = Math.max(0, size - 8 - dataOffset);
      // Every byte from the sample data to EOF is payload a preview
      // cut could hand out, whatever later chunk headers claim.
      ssndBytes = Math.max(ssndBytes, declared, buf.length - dataStart);
    }
    const next = start + size + (size % 2);
    if (next <= offset || next > buf.length) break;
    offset = next;
  }
  if (!comm) return unproven;
  const { channels, bits, rate, compression } = comm;
  if (!(channels >= 1 && channels <= 8) || ![8, 16, 24, 32].includes(bits)) return unproven;
  if (!(rate >= 8000 && rate <= 384000)) return unproven;
  const pcmCompression = ['NONE', 'sowt', 'twos', 'fl32', 'fl64', 'in24', 'in32', 'raw '].includes(compression);
  const claimSec = commFramesClaim > 0 ? commFramesClaim / rate : null;
  if (!pcmCompression) {
    return { durationSec: claimSec, distrustShort: true, recognized: true };
  }
  const frameBytes = channels * Math.ceil(bits / 8);
  const ssndFrames = ssndBytes / frameBytes;
  const frames = Math.max(commFramesClaim, ssndFrames);
  return {
    durationSec: frames > 0 ? frames / rate : null,
    distrustShort: ssndBytes === 0,
    recognized: true,
  };
}

/**
 * Ogg (Vorbis/Opus): duration is the sum over serials of each
 * serial's MAXIMUM granule over validated pages — chained streams
 * reset the granule, so the last page alone understates the file,
 * and a fake trailing page (bad CRC, segment table running past
 * EOF) is not a reading at all. A sequence gap, restart, duplicate,
 * page after EOS, or backwards granule is unaccounted content: its
 * granule is still accepted as a reading (it can only lengthen the
 * duration) and the short claim is distrusted. An identification
 * header proves the granule rate only as the stream's FIRST packet
 * (assembled across continued pages); one appearing later proves
 * nothing. A serial with no first-packet identification header has
 * no known granule rate: unproven. Data payload after the last
 * granule reading (pages at granule -1/0, or repeating the last
 * position over new data) is likewise unaccounted, as is a
 * data-bearing serial whose max granule is 0 — regardless of EOS
 * or a known rate. Legit header packets (Vorbis ID/comment/setup,
 * OpusHead/OpusTags, continued across pages included) at granule 0
 * are not data and do not distrust; a data packet continued across
 * granule -1 pages is accounted when its final page carries the
 * granule. A granule reading clears pending data packets only when
 * its advance from the last reading covers their ACTUAL durations:
 * Opus packets by their TOC byte (config frame duration x frame
 * count for codes 0-3), Vorbis packets by the mode table parsed
 * from the setup header and the ID header's block sizes (hop =
 * (previous + current blocksize) / 4). The only allowances are the
 * OpusHead pre-skip on the first clearing advance and an end trim
 * smaller than the last packet on an EOS page. An implausibly low
 * advance, an invalid Opus TOC, a Vorbis stream whose setup header
 * is missing/unparseable, or a mode past the setup table leaves the
 * packets unaccounted and distrusts the short claim — so a granule
 * creeping at the 2.5 ms / 32-sample minimum cannot launder 20 ms
 * Opus packets or long-block Vorbis packets into a short claim. An
 * empty repeat with nothing pending (a bare EOS page) is legit.
 * The allowances themselves are charged against one cumulative
 * budget for the whole file — the Vorbis first block the zero
 * first hop never accounts for, plus whatever pre-skip/end-trim a
 * clearing advance actually consumes — capped at half a second
 * plus a tenth of a percent of the claimed duration. Legit in one
 * stream, they must not reset per chained stream: hundreds of
 * two-packet chains trimmed to a 1-sample granule would otherwise
 * launder their hops behind a near-zero position, while a legit
 * chained album's per-track trims stay inside a budget that grows
 * with the duration claimed.
 */
const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let r = n << 24;
    for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
    table[n] = r >>> 0;
  }
  return table;
})();
function oggPageCrcOk(buf, start, end) {
  let crc = 0;
  for (let i = start; i < end; i++) {
    const byte = i >= start + 22 && i < start + 26 ? 0 : buf[i];
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >> 24) ^ byte) & 0xff]) >>> 0;
  }
  return crc === buf.readUInt32LE(start + 22);
}
const OGG_HEADER_SIGNATURES = {
  vorbis: [Buffer.from([0x01, ...Buffer.from('vorbis')]),
    Buffer.from([0x03, ...Buffer.from('vorbis')]),
    Buffer.from([0x05, ...Buffer.from('vorbis')])],
  opus: [Buffer.from('OpusHead'), Buffer.from('OpusTags')],
};
/**
 * Whether the stream's current packet is a legit header packet for
 * its codec and position (Vorbis ID/comment/setup, OpusHead/Tags).
 * An incomplete packet whose head is still a signature prefix counts
 * as header — it cannot yet be proven data.
 */
function oggPacketIsHeader(stream, complete) {
  const head = stream.packetHead;
  const matches = (sig) => head.length >= sig.length
    && head.subarray(0, sig.length).equals(sig);
  const prefixOf = (sig) => !complete && head.length < sig.length
    && sig.subarray(0, head.length).equals(head);
  if (stream.packetIndex === 0) {
    return matches(OGG_HEADER_SIGNATURES.vorbis[0])
      || matches(OGG_HEADER_SIGNATURES.opus[0])
      || prefixOf(OGG_HEADER_SIGNATURES.vorbis[0])
      || prefixOf(OGG_HEADER_SIGNATURES.opus[0]);
  }
  const sig = stream.codec
    ? OGG_HEADER_SIGNATURES[stream.codec][stream.packetIndex] : null;
  return !!sig && (matches(sig) || prefixOf(sig));
}
/**
 * Exact duration of one Opus packet in 48 kHz samples, from its TOC
 * byte (RFC 6716 section 3.1): config selects the frame duration
 * (SILK 10/20/40/60 ms, hybrid 10/20 ms, CELT 2.5/5/10/20 ms) and
 * the code selects the frame count (0: one, 1/2: two, 3: the count
 * in the second byte). Null when the packet cannot be a valid Opus
 * packet (empty, truncated code 2/3 header, frame count 0, or a
 * total over the 120 ms packet maximum).
 */
export function opusPacketDurationSamples(buf, offset = 0, length = buf.length - offset) {
  if (!Buffer.isBuffer(buf) || length <= 0 || offset < 0 || offset >= buf.length) return null;
  const toc = buf[offset];
  const config = toc >> 3;
  const code = toc & 0x03;
  const frameSamples = config < 12
    ? [480, 960, 1920, 2880][config & 0x03]
    : config < 16
      ? [480, 960][config & 0x01]
      : [120, 240, 480, 960][config & 0x03];
  let frames;
  if (code === 0) frames = 1;
  else if (code === 1 || code === 2) {
    if (code === 2 && length < 2) return null;
    frames = 2;
  } else {
    if (length < 2) return null;
    frames = buf[offset + 1] & 0x3f;
    if (frames === 0) return null;
  }
  const total = frames * frameSamples;
  return total <= 5760 ? total : null;
}

/**
 * Mode table (blockflags) from a Vorbis setup header packet, parsed
 * the way a decoder reads it: codebooks, time/floor/residue/mapping
 * configurations are walked (and cross-references checked) to reach
 * the modes at the end. Null when the packet is not a setup header
 * a decoder would accept — its mode durations are then unknown and
 * data packets after it are unaccounted.
 */
function vorbisSetupModes(packet, channels) {
  if (!Buffer.isBuffer(packet) || packet.length < 8 || !(channels >= 1)) return null;
  let bitPos = 7 * 8; // past "\x05vorbis"
  let failed = false;
  const read = (count) => {
    if (failed || bitPos + count > packet.length * 8) { failed = true; return 0; }
    let value = 0;
    for (let k = 0; k < count; k++) {
      value |= ((packet[(bitPos + k) >> 3] >> ((bitPos + k) & 7)) & 1) << k;
    }
    bitPos += count;
    return value >>> 0;
  };
  const skip = (count) => {
    if (failed || !(count >= 0) || bitPos + count > packet.length * 8) {
      failed = true; return;
    }
    bitPos += count;
  };
  const ilog = (x) => (x > 0 ? 32 - Math.clz32(x) : 0);
  const codebooks = read(8) + 1;
  for (let c = 0; c < codebooks && !failed; c++) {
    if (read(24) !== 0x564342) return null;
    const dimensions = read(16);
    const entries = read(24);
    if (dimensions === 0 || entries === 0) return null;
    const ordered = read(1);
    if (ordered) { // ordered lengths: one starting length, then
      // runs of entries at each successive length
      let current = 0;
      read(5);
      while (current < entries && !failed) {
        current += read(ilog(entries - current));
      }
      if (current !== entries) return null;
    } else if (read(1)) { // sparse lengths
      for (let e = 0; e < entries && !failed; e++) {
        if (read(1)) read(5);
      }
    } else {
      skip(entries * 5);
    }
    const lookup = read(4);
    if (lookup > 2) return null;
    if (lookup > 0) {
      skip(32 + 32);
      const valueBits = read(4) + 1;
      read(1);
      let values;
      if (lookup === 1) {
        // Greatest values with values^dimensions <= entries,
        // computed arithmetically: dimensions 1 with 16.7M
        // entries is a few dozen bytes of setup packet, and a
        // per-value exponentiation loop repeats per track/stream
        // carrying the same crafted private/setup. The estimate
        // is corrected with overflow-capped powers (the running
        // product stops as soon as it passes entries, so the
        // correction is a handful of multiplications).
        if (dimensions === 1) {
          values = entries;
        } else {
          values = Math.max(1,
            Math.floor(Math.exp(Math.log(entries) / dimensions)));
          const powExceeds = (base) => {
            let product = 1;
            for (let k = 0; k < dimensions; k++) {
              product *= base;
              if (product > entries) return true;
            }
            return false;
          };
          while (!powExceeds(values + 1)) values += 1;
          while (values > 1 && powExceeds(values)) values -= 1;
        }
      } else {
        values = entries * dimensions;
      }
      // Cap before skipping: the values must fit the bits the
      // packet actually carries, however large the claimed
      // table is.
      if (values > (packet.length * 8 - bitPos) / valueBits) return null;
      skip(values * valueBits);
    }
  }
  const times = read(6) + 1;
  for (let t = 0; t < times && !failed; t++) if (read(16) !== 0) return null;
  const floors = read(6) + 1;
  for (let f = 0; f < floors && !failed; f++) {
    const type = read(16);
    if (type === 0) {
      skip(8 + 16 + 16 + 6 + 8);
      const books = read(4) + 1;
      for (let b = 0; b < books && !failed; b++) if (read(8) >= codebooks) return null;
    } else if (type === 1) {
      const partitions = read(5);
      const partitionClass = [];
      let maxClass = -1;
      for (let p = 0; p < partitions && !failed; p++) {
        partitionClass.push(read(4));
        maxClass = Math.max(maxClass, partitionClass[p]);
      }
      const classDimensions = [];
      for (let cls = 0; cls <= maxClass && !failed; cls++) {
        classDimensions[cls] = read(3) + 1;
        const subclasses = read(2);
        if (subclasses !== 0 && read(8) >= codebooks) return null;
        for (let s = 0; s < 2 ** subclasses && !failed; s++) {
          const book = read(8);
          if (book > 0 && book - 1 >= codebooks) return null;
        }
      }
      read(2); // multiplier - 1
      const rangeBits = read(4);
      for (let p = 0; p < partitions && !failed; p++) {
        skip((classDimensions[partitionClass[p]] || 0) * rangeBits);
      }
    } else return null;
  }
  const residues = read(6) + 1;
  for (let r = 0; r < residues && !failed; r++) {
    if (read(16) > 2) return null;
    skip(24 + 24 + 24);
    const classifications = read(6) + 1;
    if (read(8) >= codebooks) return null;
    const cascade = [];
    for (let c = 0; c < classifications && !failed; c++) {
      cascade[c] = read(3);
      if (read(1)) cascade[c] |= read(5) << 3;
    }
    for (let c = 0; c < classifications && !failed; c++) {
      for (let stage = 0; stage < 8 && !failed; stage++) {
        if ((cascade[c] >> stage) & 1 && read(8) >= codebooks) return null;
      }
    }
  }
  const mappings = read(6) + 1;
  for (let m = 0; m < mappings && !failed; m++) {
    if (read(16) !== 0) return null;
    const submaps = read(1) ? read(4) + 1 : 1;
    if (read(1)) {
      const steps = read(8) + 1;
      for (let s = 0; s < steps && !failed; s++) {
        if (read(ilog(channels - 1)) >= channels) return null;
        if (read(ilog(channels - 1)) >= channels) return null;
      }
    }
    if (read(2) !== 0) return null;
    if (submaps > 1) {
      for (let ch = 0; ch < channels && !failed; ch++) {
        if (read(4) >= submaps) return null;
      }
    }
    for (let s = 0; s < submaps && !failed; s++) {
      if (read(8) >= times) return null;
      if (read(8) >= floors) return null;
      if (read(8) >= residues) return null;
    }
  }
  const modeCount = read(6) + 1;
  const modes = [];
  for (let m = 0; m < modeCount && !failed; m++) {
    modes.push(read(1)); // blockflag
    if (read(16) !== 0 || read(16) !== 0) return null;
    if (read(8) >= mappings) return null;
  }
  if (failed || read(1) !== 1) return null; // framing bit
  return modes;
}
/**
 * Block size of one Vorbis data packet from its first byte: bit 0
 * is the header flag (set on a data packet = invalid), the next
 * bits are the mode number into the setup table. Null when the
 * packet is not one a decoder would accept.
 */
function vorbisModeBlock(firstByte, block0, block1, modes) {
  if (!modes || (firstByte & 1)) return null;
  const modeBits = modes.length > 1 ? 32 - Math.clz32(modes.length - 1) : 0;
  let mode = 0;
  for (let k = 0; k < modeBits; k++) mode |= ((firstByte >> (1 + k)) & 1) << k;
  if (mode >= modes.length) return null;
  return modes[mode] ? block1 : block0;
}
/**
 * Vorbis configuration from a Matroska CodecPrivate element: the
 * ID/comment/setup header packets Xiph-laced together — a count
 * byte (headers - 1, so 2), Xiph sizes (255-terminated runs) for
 * the first two headers, then the three packets concatenated, the
 * setup taking the remainder. Null when the element is not that
 * shape a decoder would accept (wrong count, sizes running past
 * the element, bad signatures, invalid ID rate/block sizes, or a
 * setup header whose mode table does not parse): the track's
 * frame durations are then unknown.
 */
function vorbisCodecPrivate(buf, start, end) {
  if (end - start < 1 || end - start > 1_048_576) return null;
  if (buf[start] !== 2) return null; // three headers, count - 1
  let at = start + 1;
  const sizes = [];
  for (let h = 0; h < 2; h++) {
    let size = 0;
    for (;;) {
      if (at >= end) return null;
      const byte = buf[at];
      at += 1;
      size += byte;
      if (byte < 255) break;
    }
    sizes.push(size);
  }
  const [idSize, commentSize] = sizes;
  const setupStart = at + idSize + commentSize;
  if (setupStart >= end) return null;
  const id = buf.subarray(at, at + idSize);
  const comment = buf.subarray(at + idSize, setupStart);
  const setup = buf.subarray(setupStart, end);
  const signature = (packet, kind) => packet.length >= 7
    && packet[0] === kind && packet.toString('ascii', 1, 7) === 'vorbis';
  if (!signature(id, 0x01) || !signature(comment, 0x03)
    || !signature(setup, 0x05) || id.length < 30) return null;
  const channels = id[11];
  const rate = id.readUInt32LE(12);
  const block0 = 2 ** (id[28] & 0x0f);
  const block1 = 2 ** (id[28] >> 4);
  if (!(channels >= 1) || !(rate >= 8000 && rate <= 192000)
    || block0 < 64 || block1 < block0 || block1 > 8192
    || !(id[29] & 1)) return null;
  const modes = vorbisSetupModes(Buffer.from(setup), channels);
  if (!modes) return null;
  return { channels, rate, block0, block1, modes };
}
function oggEvidence(buf) {
  const unproven = { durationSec: null, distrustShort: true, recognized: true };
  const streams = []; // finalized { rate, maxGranule }
  const current = new Map(); // serial -> stream record
  let validPages = 0;
  let sequenceDistrust = false;
  let offset = 0;
  // CRC work budget: crafted OggS candidates with large claimed
  // pages must not turn validation into quadratic work.
  let crcBudget = buf.length * 4 + 1_000_000;
  let crcBudgetExhausted = false;
  // Packet accounting: segment table boundaries split payload into
  // packets; data packets not yet covered by a granule reading are
  // unaccounted, counted in bytes, in packets, and in the actual
  // samples those packets carry (Opus TOC / Vorbis mode hop), which
  // is what a clearing granule advance must cover. Header packets
  // are captured whole (bounded) so the ID block sizes / Opus
  // pre-skip and the Vorbis setup mode table can be read.
  // Cumulative allowance budget (see header): seconds of first-hop
  // / pre-skip / end-trim actually consumed, across every chain.
  let allowanceSecTotal = 0;
  const chargeAllowance = (stream, samples) => {
    if (!(samples > 0)) return;
    const rate = stream.rate > 0 ? stream.rate
      : stream.codec === 'opus' ? 48000 : 44100;
    allowanceSecTotal += samples / rate;
  };
  const packetExpectedSamples = (stream) => {
    if (stream.codec === 'opus') {
      const samples = opusPacketDurationSamples(
        stream.packetHead, 0, stream.packetBytes);
      if (samples == null) {
        sequenceDistrust = true; // not a valid Opus packet
        return 120;
      }
      return samples;
    }
    if (stream.codec === 'vorbis') {
      const minHop = stream.block0 > 0 ? stream.block0 / 2 : 32;
      if (!stream.modes || !(stream.block0 > 0) || !(stream.block1 >= stream.block0)
        || stream.packetBytes === 0 || (stream.packetHead[0] & 1)) {
        // No parsed setup mode table (missing/unparseable setup,
        // invalid ID block sizes), an empty packet, or a header
        // bit on a data packet: the packet's duration is unknown.
        sequenceDistrust = true;
        return minHop;
      }
      const block = vorbisModeBlock(
        stream.packetHead[0], stream.block0, stream.block1, stream.modes);
      if (block == null) { // mode past the setup table
        sequenceDistrust = true;
        return stream.block1 / 2;
      }
      // Overlap-add hop: (previous + current blocksize) / 4. The
      // first packet only primes the window and advances the
      // granule by nothing (verified against libvorbis output:
      // cumulative hops with a zero first hop land exactly on the
      // page granules).
      const hop = stream.prevVorbisBlock > 0
        ? (stream.prevVorbisBlock + block) / 4 : 0;
      if (stream.prevVorbisBlock === 0) {
        // The zero first hop leaves the first block's span
        // unaccounted by any granule: charge it to the cumulative
        // allowance budget, once per (chained) stream.
        chargeAllowance(stream, block / 2);
      }
      stream.prevVorbisBlock = block;
      return hop;
    }
    return 32; // unknown codec: rate unproven, distrusted at the end
  };
  const finishHeaderPacket = (stream) => {
    const packet = stream.packetCaptureOverflow
      ? null : Buffer.concat(stream.packetCapture);
    if (stream.packetIndex === 0) {
      stream.codec = stream.packetHead[0] === 0x01 ? 'vorbis' : 'opus';
      if (stream.codec === 'opus') {
        // Pre-skip: samples the first granule advance legitimately
        // omits. Capped — an implausible pre-skip is not an
        // allowance to hide payload behind.
        if (packet && packet.length >= 12) {
          stream.preskipAllowance = Math.min(packet.readUInt16LE(10), 3840);
        } else sequenceDistrust = true;
      } else if (packet && packet.length >= 30) {
        stream.channels = packet[11];
        stream.block0 = 2 ** (packet[28] & 0x0f);
        stream.block1 = 2 ** (packet[28] >> 4);
        if (!(stream.channels >= 1) || stream.block0 < 64
          || stream.block1 < stream.block0 || stream.block1 > 8192) {
          sequenceDistrust = true;
          stream.block0 = 0;
          stream.block1 = 0;
        }
      } else sequenceDistrust = true;
    } else if (stream.codec === 'vorbis' && stream.packetIndex === 2) {
      stream.modes = packet ? vorbisSetupModes(packet, stream.channels) : null;
      if (!stream.modes) sequenceDistrust = true;
    }
  };
  const processPackets = (stream, pageOffset, payloadStart, segmentCount) => {
    let pos = payloadStart;
    for (let k = 0; k < segmentCount; k++) {
      const len = buf[pageOffset + 27 + k];
      if (stream.packetHead.length < 8 && len > 0) {
        stream.packetHead = Buffer.concat([
          stream.packetHead,
          buf.subarray(pos, Math.min(pos + len, pos + (8 - stream.packetHead.length))),
        ]);
      }
      if (stream.packetIndex < 3 && len > 0 && !stream.packetCaptureOverflow) {
        if (stream.packetCaptureBytes + len > 1_048_576) {
          stream.packetCaptureOverflow = true;
          stream.packetCapture = [];
        } else {
          stream.packetCapture.push(buf.subarray(pos, pos + len));
          stream.packetCaptureBytes += len;
        }
      }
      stream.packetBytes += len;
      pos += len;
      if (len < 255) { // packet ends
        if (oggPacketIsHeader(stream, true)) {
          finishHeaderPacket(stream);
        } else {
          const expected = packetExpectedSamples(stream);
          stream.dataBytes += stream.packetBytes;
          stream.unaccountedDataBytes += stream.packetBytes;
          stream.unaccountedDataPackets += 1;
          stream.pendingExpectedSamples += expected;
          stream.pendingLastPacketSamples = expected;
        }
        stream.packetIndex += 1;
        stream.packetHead = Buffer.alloc(0);
        stream.packetBytes = 0;
        stream.packetCapture = [];
        stream.packetCaptureBytes = 0;
        stream.packetCaptureOverflow = false;
      }
    }
  };
  const accountGranule = (stream, granuleReading, eos = false) => {
    if (!(granuleReading > 0)) return;
    if (granuleReading < stream.lastGranule) sequenceDistrust = true;
    // Pending data packets (completed on granule -1/0 pages, or on
    // this page) clear only when the advance covers their actual
    // durations, less the Opus pre-skip on the first clearing and
    // an end trim smaller than the last packet on an EOS page. An
    // empty repeat/near-repeat, a data page creeping a sample at a
    // time, or 20 ms packets advancing at the 2.5 ms minimum claim
    // near-zero duration for real payload: distrust, and the
    // packets stay unaccounted. With nothing pending an empty
    // repeat is a bare EOS page and stands.
    if (stream.unaccountedDataPackets > 0) {
      const advance = granuleReading - stream.lastGranule;
      let allowance = stream.preskipAllowance || 0;
      if (eos) allowance += Math.max(0, stream.pendingLastPacketSamples - 1);
      if (advance + allowance >= stream.pendingExpectedSamples) {
        // Whatever of the allowance this clearing actually needed
        // (pre-skip and/or end trim) is charged cumulatively.
        chargeAllowance(stream, stream.pendingExpectedSamples - advance);
        stream.unaccountedDataBytes = 0;
        stream.unaccountedDataPackets = 0;
        stream.pendingExpectedSamples = 0;
        stream.pendingLastPacketSamples = 0;
        stream.preskipAllowance = 0;
      } else {
        sequenceDistrust = true;
      }
    }
    stream.lastGranule = Math.max(stream.lastGranule, granuleReading);
    stream.maxGranule = Math.max(stream.maxGranule, granuleReading);
  };
  while (offset + 27 <= buf.length && validPages < 1_000_000) {
    if (buf.toString('ascii', offset, offset + 4) !== 'OggS') {
      const next = buf.indexOf('OggS', offset + 1);
      if (next < 0) break;
      offset = next;
      continue;
    }
    const version = buf[offset + 4];
    const headerType = buf[offset + 5];
    const segmentCount = buf[offset + 26];
    if (version !== 0 || (headerType & ~0x07) !== 0 || offset + 27 + segmentCount > buf.length) {
      offset += 1;
      continue;
    }
    let payloadBytes = 0;
    for (let k = 0; k < segmentCount; k++) payloadBytes += buf[offset + 27 + k];
    const pageEnd = offset + 27 + segmentCount + payloadBytes;
    crcBudget -= Math.max(0, pageEnd - offset);
    if (crcBudget < 0) { crcBudgetExhausted = true; break; }
    if (pageEnd > buf.length || !oggPageCrcOk(buf, offset, pageEnd)) {
      offset += 1; // not a page: resync at the next candidate
      continue;
    }
    const granule = Number(buf.readBigInt64LE(offset + 6));
    const serial = buf.readUInt32LE(offset + 14);
    const seq = buf.readUInt32LE(offset + 18);
    const bos = (headerType & 0x02) !== 0;
    const eos = (headerType & 0x04) !== 0;
    let stream = current.get(serial);
    if (stream && bos && (stream.eos || seq === 0)) {
      // Chained stream reusing the serial: bank the finished one.
      // A chain link with no EOS before it, or a new stream whose
      // sequence does not start at 0, is a restart: distrusted.
      if (!stream.eos || seq !== 0) sequenceDistrust = true;
      streams.push(stream);
      current.delete(serial);
      stream = null;
    }
    const payloadStart = offset + 27 + segmentCount;
    const lastSegment = segmentCount > 0 ? buf[offset + 26 + segmentCount] : 0;
    const granuleReading = granule > 0 && granule < 2 ** 62 && lastSegment < 255
      ? granule : 0;
    if (stream && (seq !== ((stream.seq + 1) >>> 0) || stream.eos || bos)) {
      // Sequence gap/restart/duplicate, a page after EOS, or a BOS
      // flag mid-stream: content the validated prefix does not
      // account for. Accept the granule as a reading and distrust
      // the short claim; resync sequence so following contiguous
      // pages validate against the restarted sequence. An ID header
      // here is not the stream's first packet and proves no rate.
      sequenceDistrust = true;
      stream.seq = seq;
      stream.eos = eos;
      stream.payloadBytes += payloadBytes;
      stream.firstPacketDone = true;
      processPackets(stream, offset, payloadStart, segmentCount);
      accountGranule(stream, granuleReading, eos);
      validPages += 1;
      offset = pageEnd;
      continue;
    }
    if (!stream) {
      stream = {
        rate: 0, maxGranule: 0, lastGranule: 0, seq: seq - 1, eos: false,
        payloadBytes: 0,
        // Only a stream starting at sequence 0 can present its
        // first packet; a later start has already lost it.
        firstPacketDone: seq !== 0,
        firstPacketHead: Buffer.alloc(0), firstPacketLen: 0,
        codec: null, packetIndex: 0, packetHead: Buffer.alloc(0),
        packetBytes: 0, dataBytes: 0, unaccountedDataBytes: 0, unaccountedDataPackets: 0,
        packetCapture: [], packetCaptureBytes: 0, packetCaptureOverflow: false,
        channels: 0, block0: 0, block1: 0, modes: null, prevVorbisBlock: 0,
        preskipAllowance: 0, pendingExpectedSamples: 0, pendingLastPacketSamples: 0,
      };
      if (seq !== 0) sequenceDistrust = true;
      current.set(serial, stream);
    }
    stream.seq = seq;
    stream.eos = eos;
    stream.payloadBytes += payloadBytes;
    validPages += 1;
    if (!stream.firstPacketDone && segmentCount > 0) {
      // Assemble the first packet (it may continue across pages, and
      // may share its last page with following packets — only its
      // own bytes count toward the identification header).
      let packetBytes = 0;
      let packetEnds = false;
      for (let k = 0; k < segmentCount; k++) {
        const segment = buf[offset + 27 + k];
        packetBytes += segment;
        if (segment < 255) { packetEnds = true; break; }
      }
      if (stream.firstPacketHead.length < 64) {
        stream.firstPacketHead = Buffer.concat([
          stream.firstPacketHead,
          buf.subarray(payloadStart,
            Math.min(pageEnd, payloadStart + packetBytes,
              payloadStart + (64 - stream.firstPacketHead.length))),
        ]);
      }
      stream.firstPacketLen += packetBytes;
      if (packetEnds) stream.firstPacketDone = true;
      const head = stream.firstPacketHead;
      if (!stream.rate && stream.firstPacketLen >= 16 && head.length >= 16) {
        if (head.toString('ascii', 0, 8) === 'OpusHead') {
          stream.rate = 48000; // Opus granules always tick at 48 kHz
        } else if (head[0] === 0x01 && head.toString('ascii', 1, 7) === 'vorbis') {
          const rate = head.readUInt32LE(12);
          if (rate >= 8000 && rate <= 192000) stream.rate = rate;
        }
      }
    }
    // Granule -1 (or a continued packet, last segment 255) ends no
    // packet and carries no position: data payload on such a page
    // stays unaccounted until a later granule reading covers it.
    processPackets(stream, offset, payloadStart, segmentCount);
    accountGranule(stream, granuleReading, eos);
    offset = pageEnd;
  }
  if (validPages === 0) return unproven;
  let durationSec = 0;
  let distrustShort = false;
  const accountStream = (stream) => {
    // Data payload no granule reading accounts for — trailing pages
    // after the last granule, an unfinished data packet, or a
    // data-bearing serial whose max granule is 0 — distrusts the
    // short claim regardless of EOS or a known rate. Header packets
    // never enter this count.
    const incompleteData = stream.packetBytes > 0
      && !oggPacketIsHeader(stream, false) ? stream.packetBytes : 0;
    if (stream.unaccountedDataBytes + incompleteData > 0
      || stream.unaccountedDataPackets > 0) distrustShort = true;
    if (!(stream.maxGranule > 0)) return;
    if (stream.rate > 0) durationSec += stream.maxGranule / stream.rate;
    else {
      // Unknown codec/rate: count it at the Opus tick as a reading,
      // but the claim is unproven and fallback binds the cut.
      durationSec += stream.maxGranule / 48000;
      distrustShort = true;
    }
  };
  // Banked chains plus live serials, iterated in place — no
  // spread copy of either collection.
  for (const stream of streams) accountStream(stream);
  for (const stream of current.values()) accountStream(stream);
  // Allowances consumed past the cumulative cap are payload the
  // claimed position never accounted for, however legit each
  // chain's trim looked alone.
  if (allowanceSecTotal > 0.5 + durationSec * 0.001) distrustShort = true;
  return {
    durationSec: durationSec > 0 ? durationSec : null,
    distrustShort: distrustShort || sequenceDistrust || crcBudgetExhausted || !(durationSec > 0),
    recognized: true,
  };
}

/** ADTS AAC: scan frames, 1024 samples each at the header rate. */
const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
function adtsFrameAt(buf, i) {
  if (i + 7 > buf.length || buf[i] !== 0xff || (buf[i + 1] & 0xf6) !== 0xf0) return null;
  const rateIndex = (buf[i + 2] >> 2) & 0x0f;
  const rate = ADTS_RATES[rateIndex];
  if (!rate) return null;
  const frameLen = ((buf[i + 3] & 0x03) << 11) | (buf[i + 4] << 3) | (buf[i + 5] >> 5);
  const blocks = (buf[i + 6] & 0x03) + 1; // raw data blocks per frame
  if (frameLen < 7) return null;
  return { rate, frameLen, samples: 1024 * blocks };
}
function adtsDurationSec(buf) {
  let i = 0;
  if (buf.toString('ascii', 0, 3) === 'ID3' && buf.length > 10) {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    i = 10 + size + ((buf[5] & 0x10) ? 10 : 0);
  }
  const first = adtsFrameAt(buf, i);
  if (!first) return null;
  let pos = i;
  let samples = 0;
  let frames = 0;
  while (pos + 7 <= buf.length && frames < 5_000_000) {
    const frame = adtsFrameAt(buf, pos);
    if (!frame || frame.rate !== first.rate || pos + frame.frameLen > buf.length) break;
    samples += frame.samples;
    frames += 1;
    pos += frame.frameLen;
  }
  if (frames === 0) return null;
  let sec = samples / first.rate;
  const trailing = buf.length - pos;
  if (trailing > 512) sec += (trailing * 8) / 8000; // lowest plausible AAC bitrate
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

/**
 * WebM/Matroska (EBML) probe: track kinds for the ceiling decision
 * and a duration that is the LONGEST of the first Info's Duration,
 * the last block timestamp, per-track frame count x DefaultDuration,
 * and a frame-count floor (minimum frame duration per codec) that
 * binds even without DefaultDuration. Opus blocks floor by their
 * actual TOC frame durations (lace sizes parsed for Xiph, fixed,
 * and EBML lacing; an invalid TOC or lace sizes running past the
 * block distrust), not the 2.5 ms minimum. Vorbis blocks floor by
 * their actual mode hops ((previous + current blocksize) / 4, zero
 * first hop), read from the Xiph-laced ID/comment/setup headers in
 * CodecPrivate and each frame's mode byte, laced frames included;
 * a Vorbis track whose CodecPrivate is missing or unparseable, or
 * a frame whose mode is past the setup table, distrusts. Track
 * fields (TrackNumber, TrackType, CodecID, CodecPrivate,
 * DefaultDuration) count only as direct TrackEntry children, and
 * a TrackEntry defines a track only inside a segment-level
 * Tracks element: a field nested in a Video/Audio subelement, or
 * a Tracks/TrackEntry nested in Tags/Cluster/a TrackEntry, is
 * not metadata a decoder reads there and distrusts the claim
 * instead of defining the track. Only the
 * FIRST segment-level
 * Info's TimestampScale/Duration count — Info is a Segment child, so
 * an Info nested in Tags/Cluster/Tracks (or a fake Segment) neither
 * counts nor consumes the first-Info slot, a second segment Info and
 * scale/duration elements spelled outside Info cannot rescale the
 * reading, and no segment-level Info at all distrusts a short claim.
 * More than one root Segment — a sibling after a known-size first
 * Segment, or an appended Segment element inside an unknown-size
 * first Segment — distrusts and is skipped whole: the first
 * Segment's Info/tracks/blocks stand. A Segment nested deeper
 * (e.g. in Tags) is not a root Segment. Unknown size is legit only
 * for Segment and Cluster (the streaming shapes); an unknown-size
 * element of any other type distrusts and is scanned past — its
 * payload is read as the sibling sequence it was hiding, resyncing
 * byte by byte over garbage and unrecognised IDs, so a long
 * cluster or a whole Segment behind an unknown-size Void/Info/
 * Tracks/Tags still enters the reading instead of being swallowed
 * to the parent end.
 * A malformed element header terminating a walk (unreadable ID or
 * size, a header or element claiming past the parent end) with
 * substantial bytes of the parent left unexamined distrusts the
 * short claim; a small trailing garbage tail does not.
 * The stored codec list per track is deduped and capped small:
 * a real track carries one CodecID, so repeats store once and
 * distinct codecs past the cap distrust and are not stored —
 * an unbounded list made the per-CodecID conflict check and the
 * per-block Opus/Vorbis checks quadratic in element count, and
 * spread minima/merges over it overflowed the argument stack.
 * Codec summary flags (Opus/Vorbis/audio/video, smallest known
 * frame) are still noted for every CodecID spelled, capped or
 * not, so a strict codec past the cap keeps its floor/kind
 * reading under distrust instead of being dropped.
 * The scale is sanity-checked, TimestampScale=0 included: zero is
 * not the default scale. A video track with no blocks proves
 * nothing about the kind; unknown/PCM audio codecs and claim-only
 * durations (Info with no blocks) are distrusted.
 * Returns { durationSec, kind, distrustShort } or null.
 */
const EBML_MASTER = new Set([
  0x1a45dfa3, 0x18538067, 0x114d9b74, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0xe1,
  0x1f43b675, 0xa0, 0x1941a469, 0x1254c367, 0x7373, 0x61a7, 0x6264, 0x1c53bb6b,
]);
// IDs recognised while scanning past an unknown-size element:
// masters, the leaves this probe reads, and the common EBML /
// Matroska elements around them. Anything else is resynced over
// byte by byte rather than trusted to skip its claimed payload.
const EBML_KNOWN = new Set([
  ...EBML_MASTER,
  0x1043a770, 0x6d80, 0x6d7b, 0x63c0, 0x67c8, 0x6924, 0x4dbb, 0xbb, 0xb7,
  0xb6, 0x8f, 0x536e, 0xec, 0xbf, 0x2ad7b1, 0x4489, 0xd7, 0x83, 0x86,
  0x23e383, 0xe7, 0xa3, 0xa1, 0x4286, 0x42f7, 0x42f2, 0x42f3, 0x4282,
  0x4287, 0x4285, 0x73a4, 0x7384, 0x3cb923, 0x3c83ab, 0x3eb923, 0x3e83bb,
  0x4461, 0x7ba9, 0x4d80, 0x5741, 0x53ab, 0x53ac, 0xb9, 0x88, 0x55ee,
  0x9c, 0xaa, 0x9e, 0x56aa, 0x56bb, 0x23314f, 0x22b59c, 0x22b59d, 0x63a2,
  0x6fab, 0xb0, 0xba, 0x9a, 0x54b0, 0x54ba, 0x54b2, 0x54b3, 0x54b4,
  0x54b5, 0x54b6, 0x54b7, 0x54b8, 0x54b9, 0xb5, 0x9f, 0x78b5, 0xa7,
  0xab, 0xb3, 0xf7, 0xf0, 0xf1, 0x466e, 0x4660, 0x465c, 0x46ae, 0x467e,
  0x45a3, 0x4487, 0x4485, 0x447a, 0x4484, 0x73c5, 0x63ca, 0x63c5, 0x63c4,
]);
// Minimum seconds one audio frame can carry, by codec. Opus frames
// go down to 2.5 ms; AAC is 1024 samples at up to 192 kHz. Anything
// else audio gets the Opus floor and a distrust flag.
const EBML_AUDIO_MIN_FRAME_SEC = {
  A_OPUS: 0.0025, A_AAC: 1024 / 192000, A_VORBIS: 0.0025,
  A_FLAC: 16 / 192000, A_MPEG_L3: 576 / 48000, A_MPEG_L2: 1152 / 48000,
  A_MPEG_L1: 384 / 48000, A_AC3: 1536 / 48000, A_EAC3: 1536 / 48000,
  A_DTS: 512 / 192000, A_TRUEHD: 40 / 192000,
};
// Stored distinct codecs per track. One is real; a handful
// leaves room for conflicting spellings to be read strictly
// before the cap distrusts and stops storing.
const EBML_MAX_STORED_CODECS = 8;
// Math.max(...values) overflows the argument stack once values
// runs to hundreds of thousands (per-track readings) and throws
// out of the probe; the maximum is a loop.
function maxOf(values) {
  let max = -Infinity;
  for (const value of values) if (value > max) max = value;
  return max;
}

export function ebmlProbe(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (!(buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3)) return null;
  let timestampScale = null; // first Info only
  let infoDurationTicks = 0;
  let infoSeen = 0;
  let rootSegmentSeen = 0;
  let maxBlockTicks = 0;
  let sawBlock = false;
  let distrustShort = false;
  const tracks = new Map(); // number -> track record
  let currentTrack = null;
  let clusterTicks = 0;
  let clusterHasTimestamp = false;
  let elements = 0;

  const readId = (at, end) => {
    if (at >= end) return null;
    const first = buf[at];
    let len = 1;
    while (len <= 4 && !(first & (0x80 >> (len - 1)))) len += 1;
    if (len > 4 || at + len > end) return null;
    let id = 0;
    for (let k = 0; k < len; k++) id = id * 256 + buf[at + k];
    return { id, len };
  };
  const readSize = (at, end) => {
    if (at >= end) return null;
    const first = buf[at];
    let len = 1;
    while (len <= 8 && !(first & (0x80 >> (len - 1)))) len += 1;
    if (len > 8 || at + len > end) return null;
    let value = first & (0xff >> len);
    let unknown = value === (0xff >> len);
    for (let k = 1; k < len; k++) {
      value = value * 256 + buf[at + k];
      if (buf[at + k] !== 0xff) unknown = false;
    }
    return { size: unknown ? -1 : value, len };
  };
  const readUint = (at, len) => {
    let v = 0;
    for (let k = 0; k < len && k < 8; k++) v = v * 256 + buf[at + k];
    return v;
  };
  // Note one spelled codec on a track: summary flags/minimum for
  // every spelling (so strictness survives the storage cap),
  // deduped storage up to the cap, distrust past it. The stored
  // list never exceeds the cap, so the includes() dedupe check
  // here and every later scan of the list are bounded.
  const noteCodec = (track, codec) => {
    if (codec === 'A_OPUS') track.hasOpus = true;
    if (codec === 'A_VORBIS') track.hasVorbis = true;
    if (codec.startsWith('A_')) track.codecAudio = true;
    if (codec.startsWith('V_')) track.codecVideo = true;
    const minFrameSec = EBML_AUDIO_MIN_FRAME_SEC[codec];
    if (minFrameSec > 0 && minFrameSec < track.minKnownFrameSec) {
      track.minKnownFrameSec = minFrameSec;
    }
    if (track.codecs.includes(codec)) return;
    if (track.codecs.length >= EBML_MAX_STORED_CODECS) {
      distrustShort = true; // distinct codecs past the cap
      return;
    }
    track.codecs.push(codec);
  };

  // ctx describes the parent element: { infoFirst,
  // parentIsRootSegment, parentKind } — Info counts only as a
  // direct child of the root Segment, a TrackEntry only inside a
  // segment-level Tracks, and track fields only as direct
  // TrackEntry children, so parent context decides, not order.
  const walk = (start, end, depth, ctx) => {
    let at = start;
    // Set once an unknown-size non-Segment/Cluster element has
    // been scanned past in this sibling sequence: from there the
    // bytes are untrusted framing, so garbage, unrecognised IDs,
    // and headers claiming past the parent resync byte by byte
    // instead of ending the scan or skipping a claimed payload.
    let scanningPastUnknown = false;
    // Malformed-header termination: substantial unexamined bytes
    // left in this parent distrust the short claim.
    const malformedTermination = (atPos) => {
      if (end - atPos > 4096) distrustShort = true;
    };
    while (at < end && elements < 2_000_000) {
      const idr = readId(at, end);
      if (!idr) {
        if (scanningPastUnknown) { at += 1; continue; }
        malformedTermination(at);
        return;
      }
      const sizer = readSize(at + idr.len, end);
      if (!sizer) {
        if (scanningPastUnknown) { at += 1; continue; }
        malformedTermination(at);
        return;
      }
      const payload = at + idr.len + sizer.len;
      if (payload > end) {
        if (scanningPastUnknown) { at += 1; continue; }
        malformedTermination(at);
        return;
      }
      const { id } = idr;
      if (scanningPastUnknown
        && (!EBML_KNOWN.has(id)
          || (sizer.size >= 0 && payload + sizer.size > end))) {
        at += 1;
        continue;
      }
      elements += 1;
      if (sizer.size >= 0 && payload + sizer.size > end) {
        // Element claiming past the parent end swallows the
        // remaining bytes unexamined.
        malformedTermination(at);
      }
      const payloadEnd = sizer.size < 0 ? end : Math.min(end, payload + sizer.size);
      if (id === 0x18538067 && (depth === 0 || ctx.parentIsRootSegment)) {
        // Root Segment: at the top level, or appended inside an
        // unknown-size first Segment (concatenated file). Only the
        // first stands; a second distrusts and its Info/tracks/
        // blocks are skipped, never merged into the reading.
        rootSegmentSeen += 1;
        if (rootSegmentSeen > 1) {
          distrustShort = true;
          if (sizer.size < 0) return;
          at = payloadEnd;
          continue;
        }
      }
      if (sizer.size < 0 && id !== 0x18538067 && id !== 0x1f43b675) {
        // Unknown size is legit only for Segment/Cluster. Any
        // other unknown-size element distrusts and is scanned
        // past: continue over its payload as this same sibling
        // sequence (same context), so the Info/Tracks/cluster/
        // Segment it was swallowing to the parent end is read.
        // The element itself contributes no reading.
        distrustShort = true;
        scanningPastUnknown = true;
        at = payload;
        continue;
      }
      if (EBML_MASTER.has(id) && depth < 8) {
        const childCtx = {
          infoFirst: false, parentKind: 'other',
          parentIsRootSegment: id === 0x18538067 && depth === 0,
        };
        if (childCtx.parentIsRootSegment) childCtx.parentKind = 'rootSegment';
        const savedTrack = currentTrack;
        const segmentTracks = id === 0x1654ae6b
          && ctx.parentKind === 'rootSegment';
        const trackEntry = id === 0xae && ctx.parentKind === 'segmentTracks';
        if (id === 0x1654ae6b && !segmentTracks) {
          // Tracks is a Segment child: nested in Tags/Cluster/a
          // TrackEntry (or outside the Segment) it defines no
          // tracks a decoder would use, and distrusts the claim.
          distrustShort = true;
        }
        if (id === 0xae && !trackEntry) {
          // TrackEntry outside a segment-level Tracks likewise.
          distrustShort = true;
        }
        if (id === 0x1549a966 && ctx.parentIsRootSegment) {
          // Segment-level Info: only the first one counts. A nested
          // Info is not segment metadata and does not consume the slot.
          infoSeen += 1;
          childCtx.infoFirst = infoSeen === 1;
        } else if (segmentTracks) { // Tracks
          childCtx.parentKind = 'segmentTracks';
        } else if (trackEntry) { // TrackEntry
          currentTrack = {
            number: 0, type: 0, codecs: [], defaultDurationNs: 0,
            hasOpus: false, hasVorbis: false,
            codecAudio: false, codecVideo: false,
            minKnownFrameSec: Infinity,
            frames: 0, blocks: 0, opusSamples: 0,
            vorbis: null, vorbisPrivateSeen: false,
            vorbisSamples: 0, prevVorbisBlock: 0,
          };
          childCtx.parentKind = 'trackEntry';
        } else if (id === 0x1f43b675) { // Cluster
          clusterTicks = 0;
          clusterHasTimestamp = false;
        }
        walk(payload, payloadEnd, depth + 1, childCtx);
        if (trackEntry && currentTrack) {
          if (currentTrack.number > 0) {
            const existing = tracks.get(currentTrack.number);
            if (existing) {
              // Redefinition: strictest reading wins, conflict is
              // distrusted. Frames already counted stay counted.
              if ((existing.type && currentTrack.type && existing.type !== currentTrack.type)
                || (existing.codecs.length && currentTrack.codecs.length
                  && existing.codecs[0] !== currentTrack.codecs[0])) {
                distrustShort = true;
              }
              if (currentTrack.type === 2) existing.type = 2;
              // Merge by loop, never a spread push: the stored
              // list is capped/deduped, and the summary flags
              // carry codecs spelled past the cap in either
              // entry, so strictness merges with the list.
              existing.hasOpus = existing.hasOpus || currentTrack.hasOpus;
              existing.hasVorbis = existing.hasVorbis || currentTrack.hasVorbis;
              existing.codecAudio = existing.codecAudio || currentTrack.codecAudio;
              existing.codecVideo = existing.codecVideo || currentTrack.codecVideo;
              existing.minKnownFrameSec = Math.min(
                existing.minKnownFrameSec, currentTrack.minKnownFrameSec);
              for (const codec of currentTrack.codecs) {
                noteCodec(existing, codec);
              }
              if (currentTrack.vorbisPrivateSeen) {
                // A redefined Vorbis configuration must agree with
                // the first; a conflicting or unparseable second
                // CodecPrivate distrusts and the first stands.
                const a = existing.vorbis;
                const b = currentTrack.vorbis;
                if (existing.vorbisPrivateSeen
                  && (!a || !b || a.rate !== b.rate || a.block0 !== b.block0
                    || a.block1 !== b.block1
                    || a.modes.join(',') !== b.modes.join(','))) {
                  distrustShort = true;
                } else if (!existing.vorbisPrivateSeen) {
                  existing.vorbis = b;
                  existing.vorbisPrivateSeen = true;
                }
              }
              existing.defaultDurationNs = Math.max(
                existing.defaultDurationNs, currentTrack.defaultDurationNs);
            } else {
              tracks.set(currentTrack.number, currentTrack);
            }
          }
          currentTrack = savedTrack;
        }
      } else if (id === 0x2ad7b1 && ctx.infoFirst) { // TimestampScale
        const v = readUint(payload, payloadEnd - payload);
        // Zero (or an empty element) is not the default scale: it
        // distrusts, and as the first scale element it still wins
        // the slot over a later valid-looking duplicate.
        if (v === 0) distrustShort = true;
        if (timestampScale == null) timestampScale = v;
      } else if (id === 0x4489 && ctx.infoFirst) { // Duration (float ticks)
        const len = payloadEnd - payload;
        const v = len === 4 ? buf.readFloatBE(payload) : len === 8 ? buf.readDoubleBE(payload) : 0;
        if (Number.isFinite(v) && v > 0) infoDurationTicks = Math.max(infoDurationTicks, v);
      } else if ((id === 0xd7 || id === 0x83 || id === 0x86
        || id === 0x63a2 || id === 0x23e383)
        && !(currentTrack && ctx.parentKind === 'trackEntry')) {
        // A track field spelled anywhere but directly inside its
        // TrackEntry (nested in Video/Audio/ContentEncodings, in
        // Tags, at segment level) is not read by a decoder there:
        // it defines nothing and distrusts the short claim.
        distrustShort = true;
      } else if (id === 0xd7 && currentTrack) {
        currentTrack.number = readUint(payload, payloadEnd - payload);
      } else if (id === 0x83 && currentTrack) {
        const type = readUint(payload, payloadEnd - payload);
        if (currentTrack.type && type && currentTrack.type !== type) distrustShort = true;
        // Audio type wins a conflict inside one entry (strictest).
        if (type === 2 || !currentTrack.type) currentTrack.type = type;
      } else if (id === 0x86 && currentTrack) {
        const codec = buf.toString('ascii', payload, Math.min(payloadEnd, payload + 32));
        // Conflict check over the capped stored list only: a
        // codec different from every stored one distrusts, as
        // before; repeats dedupe inside noteCodec.
        if (currentTrack.codecs.length && !currentTrack.codecs.includes(codec)) {
          distrustShort = true;
        }
        noteCodec(currentTrack, codec);
      } else if (id === 0x63a2 && currentTrack) { // CodecPrivate
        // One CodecPrivate per track entry: a second distrusts and
        // the first stands. Parsed as Vorbis headers here; only a
        // track that claims A_VORBIS is held to the result (an
        // OpusHead/AAC private is not Vorbis-shaped and is ignored).
        if (currentTrack.vorbisPrivateSeen) {
          distrustShort = true;
        } else {
          currentTrack.vorbisPrivateSeen = true;
          currentTrack.vorbis = vorbisCodecPrivate(buf, payload, payloadEnd);
        }
      } else if (id === 0x23e383 && currentTrack) {
        currentTrack.defaultDurationNs = Math.max(
          currentTrack.defaultDurationNs, readUint(payload, payloadEnd - payload));
      } else if (id === 0xe7) { // Cluster Timestamp
        clusterTicks = readUint(payload, payloadEnd - payload);
        clusterHasTimestamp = true;
      } else if (id === 0xa3 || id === 0xa1) { // SimpleBlock / Block
        const trackVint = readSize(payload, payloadEnd);
        if (trackVint && trackVint.size > 0 && payload + trackVint.len + 3 <= payloadEnd) {
          const rel = buf.readInt16BE(payload + trackVint.len);
          const flags = buf[payload + trackVint.len + 2];
          // Lacing: bits 1-2 select the lace type; a frame-count
          // byte and lace sizes follow. Frame sizes are parsed so
          // Opus frames can be read at their actual TOC durations
          // and Vorbis frames at their mode hops; lace sizes
          // running past the block distrust.
          let frames = 1;
          let frameSizes = null;
          let frameStart = payload + trackVint.len + 3;
          const laceType = (flags >> 1) & 0x03;
          if (laceType !== 0) {
            if (frameStart < payloadEnd) {
              frames = buf[frameStart] + 1;
              frameStart += 1;
              frameSizes = [];
              let laceOk = true;
              if (laceType === 1) { // Xiph: 255-terminated sizes
                for (let f = 0; f < frames - 1 && laceOk; f++) {
                  let size = 0;
                  for (;;) {
                    if (frameStart >= payloadEnd) { laceOk = false; break; }
                    const byte = buf[frameStart];
                    frameStart += 1;
                    size += byte;
                    if (byte < 255) break;
                  }
                  frameSizes.push(size);
                }
              } else if (laceType === 2) { // fixed-size frames
                const remaining = payloadEnd - frameStart;
                if (remaining % frames !== 0) laceOk = false;
                else frameSizes = new Array(frames).fill(remaining / frames);
              } else { // EBML: first size, then signed deltas
                const first = readSize(frameStart, payloadEnd);
                if (!first || first.size < 0) laceOk = false;
                else {
                  frameSizes.push(first.size);
                  frameStart += first.len;
                  for (let f = 1; f < frames - 1 && laceOk; f++) {
                    const deltaVint = readSize(frameStart, payloadEnd);
                    if (!deltaVint || deltaVint.size < 0) { laceOk = false; break; }
                    // Signed vint: value is biased by 2^(7*len-1)-1.
                    const bias = 2 ** (7 * deltaVint.len - 1) - 1;
                    const size = frameSizes[f - 1] + deltaVint.size - bias;
                    if (size < 0) { laceOk = false; break; }
                    frameSizes.push(size);
                    frameStart += deltaVint.len;
                  }
                }
              }
              if (laceOk && laceType !== 2) {
                const last = payloadEnd - frameStart
                  - frameSizes.reduce((a, b) => a + b, 0);
                if (last < 0) laceOk = false;
                else frameSizes.push(last);
              }
              if (!laceOk) {
                distrustShort = true;
                frameSizes = null;
              }
            } else {
              distrustShort = true;
            }
          } else {
            frameSizes = [payloadEnd - frameStart];
          }
          sawBlock = true;
          if (clusterHasTimestamp) {
            maxBlockTicks = Math.max(maxBlockTicks, clusterTicks + rel);
          } else {
            maxBlockTicks = Math.max(maxBlockTicks, rel);
          }
          const track = tracks.get(trackVint.size);
          if (track) {
            track.frames += frames;
            track.blocks += 1;
            // Per-block codec checks read the summary flags,
            // never scan the codec list: O(1) per block however
            // many CodecIDs were spelled.
            if (frameSizes && track.hasOpus) {
              let at = frameStart;
              for (const size of frameSizes) {
                const samples = opusPacketDurationSamples(buf, at, size);
                if (samples == null) {
                  distrustShort = true; // not a valid Opus packet
                  track.opusSamples += 120;
                } else {
                  track.opusSamples += samples;
                }
                at += size;
              }
            }
            if (frameSizes && track.hasVorbis) {
              if (!track.vorbis) {
                // Missing/unparseable CodecPrivate: the mode table
                // is unknown, so frame durations are unproven.
                distrustShort = true;
              } else {
                let at = frameStart;
                for (const size of frameSizes) {
                  const blockSize = size > 0
                    ? vorbisModeBlock(buf[at], track.vorbis.block0,
                      track.vorbis.block1, track.vorbis.modes)
                    : null;
                  if (blockSize == null) {
                    // Empty frame, header bit, or mode past the
                    // setup table: not a decodable packet.
                    distrustShort = true;
                  } else {
                    // Overlap-add hop, zero for the first frame
                    // (it only primes the window), as in Ogg.
                    track.vorbisSamples += track.prevVorbisBlock > 0
                      ? (track.prevVorbisBlock + blockSize) / 4 : 0;
                    track.prevVorbisBlock = blockSize;
                  }
                  at += size;
                }
              }
            }
          } else {
            distrustShort = true; // blocks for an undefined track
          }
        }
      }
      if (sizer.size < 0) return; // unknown-size element runs to parent end
      at = payloadEnd;
    }
    if (elements >= 2_000_000 && at < end) malformedTermination(at);
  };
  walk(0, buf.length, 0, {
    infoFirst: false, parentKind: 'root', parentIsRootSegment: false,
  });
  if (infoSeen === 0) distrustShort = true; // no segment-level Info

  // Scale sanity: real muxers write 1,000..10,000,000 ns/tick
  // (default 1,000,000). Outside that the ticks cannot be read at
  // face value — fall back to the default scale and distrust short.
  let effectiveScale = 1_000_000;
  if (timestampScale != null) {
    if (timestampScale >= 1000 && timestampScale <= 10_000_000) {
      effectiveScale = timestampScale;
    } else {
      distrustShort = true;
    }
  }
  const readings = [];
  if (infoDurationTicks > 0) readings.push((infoDurationTicks * effectiveScale) / 1e9);
  if (maxBlockTicks > 0) readings.push((maxBlockTicks * effectiveScale) / 1e9);
  let hasVideo = false;
  let hasAudio = false;
  let anyVideoTrack = false;
  let anyAudioTrack = false;
  for (const track of tracks.values()) {
    const codecAudio = track.codecAudio;
    const codecVideo = track.codecVideo;
    const isAudio = track.type === 2 || codecAudio;
    const isVideo = !isAudio && (track.type === 1 || codecVideo);
    if (isAudio) anyAudioTrack = true;
    if (isVideo) anyVideoTrack = true;
    // Kind is proven by blocks, not by a track header alone.
    if (isVideo && track.frames > 0) hasVideo = true;
    if (isAudio && track.frames > 0) hasAudio = true;
    if (track.frames > 0 && track.defaultDurationNs > 0) {
      readings.push((track.frames * track.defaultDurationNs) / 1e9);
    }
    if (track.opusSamples > 0) {
      // Actual TOC durations, not the 2.5 ms frame minimum.
      readings.push(track.opusSamples / 48000);
    }
    if (track.hasVorbis && !track.vorbis) {
      // No parseable CodecPrivate mode table: frame durations are
      // unproven however the Info/DefaultDuration claim reads.
      distrustShort = true;
    }
    if (track.vorbisSamples > 0 && track.vorbis) {
      // Actual mode hops at the ID header's rate.
      readings.push(track.vorbisSamples / track.vorbis.rate);
    }
    if (track.frames > 0) {
      // Frame-count floor without DefaultDuration.
      if (isVideo) {
        readings.push(track.frames / 240);
      } else if (isAudio) {
        // Smallest known frame by loop over the capped stored
        // list, seeded with the summary minimum noted for every
        // spelling (past-cap codecs included) — never a spread
        // minimum over an unbounded list.
        let minKnown = track.minKnownFrameSec;
        for (const codec of track.codecs) {
          const v = EBML_AUDIO_MIN_FRAME_SEC[codec];
          if (v > 0 && v < minKnown) minKnown = v;
        }
        if (Number.isFinite(minKnown)) {
          readings.push(track.frames * minKnown);
        } else {
          // Unknown/PCM audio codec: conservative floor + distrust.
          readings.push(track.frames * 0.0025);
          distrustShort = true;
        }
      } else {
        readings.push(track.frames / 240);
        distrustShort = true;
      }
    }
  }
  if (!sawBlock) distrustShort = true; // Info claim with no blocks
  const durationSec = readings.length ? maxOf(readings) : null;
  return {
    durationSec: durationSec && Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null,
    kind: hasVideo ? 'video'
      : hasAudio ? 'audio'
        : anyAudioTrack ? 'audio'
          : anyVideoTrack ? 'video' : null,
    distrustShort,
  };
}

/**
 * Seconds for an uploaded audio/video file.
 * The bytes decide first (header/frame evidence, then ffprobe); the
 * uploader's declared duration is only a fallback for formats the
 * bytes do not identify at all. A recognised container whose duration
 * cannot be read returns 0, never the declared value — otherwise the
 * declared claim is stored and later read back as corroboration.
 * Returns 0 when nothing readable is available.
 * @param {{ buffer?: Buffer, mimeType?: string, filePath?: string|null, declared?: number }} [opts]
 * @returns {Promise<number>}
 */
export async function resolveAudioDurationSec(opts = {}) {
  // Millisecond precision: a short clip (a half-second animation render, a
  // 1.6 s sound effect) keeps its real length instead of rounding to 0 or 2,
  // which would hide it from duration-based checks and preview cutting.
  const ms = (n) => Math.round(n * 1000) / 1000;
  let probedSec = 0;
  let recognized = false;
  try {
    const evidence = opts.buffer ? probeAudioEvidence(opts.buffer) : null;
    if (evidence) {
      recognized = evidence.recognized;
      if (evidence.durationSec > 0) probedSec = evidence.durationSec;
    }
  } catch (err) {
    logger.error('durationFromAudioBuffer failed', { error: err?.message || String(err) });
  }
  if (opts.filePath) {
    const probed = await probeMedia(opts.filePath);
    if (probed?.duration > 0) probedSec = Math.max(probedSec, probed.duration);
  }
  if (probedSec > 0) return ms(probedSec);
  // A recognised container with no readable duration (FLAC total=0
  // with no frames, invalid Ogg pages, claim-only EBML) must not
  // inherit the declared value: that value would be stored and then
  // read back as if it corroborated the short claim. 0 = unknown,
  // and the preview cut falls back instead of serving whole.
  if (recognized) return 0;
  const declaredN = Number(opts.declared);
  if (Number.isFinite(declaredN) && declaredN > 0) return ms(declaredN);
  return 0;
}

/**
 * Transcode a JPEG/PNG image to WebP at quality 80.
 * @param {string} inputPath
 * @param {string} outputDir
 * @returns {Promise<{path: string, mimeType: string, sizeBytes: number}|null>}
 */
export async function transcodeImage(inputPath, outputDir) {
  try {
    const baseName = path.basename(inputPath, path.extname(inputPath));
    const outputPath = path.join(outputDir, `${baseName}.webp`);

    await execFileAsync('ffmpeg', [
      '-y',
      '-i', inputPath,
      '-quality', '80',
      '-codec:v', 'libwebp',
      outputPath,
    ]);

    const stats = await stat(outputPath);
    return {
      path: outputPath,
      mimeType: 'image/webp',
      sizeBytes: stats.size,
    };
  } catch (err) {
    logger.error('transcodeImage failed', { inputPath, error: err.message });
    return null;
  }
}

/**
 * Transcode MP3/WAV/FLAC audio to Opus at 128k bitrate.
 * Keeps the original file intact.
 * @param {string} inputPath
 * @param {string} outputDir
 * @returns {Promise<{path: string, originalPath: string, mimeType: string, sizeBytes: number}|null>}
 */
export async function transcodeAudio(inputPath, outputDir) {
  try {
    const baseName = path.basename(inputPath, path.extname(inputPath));
    const outputPath = path.join(outputDir, `${baseName}.opus`);

    await execFileAsync('ffmpeg', [
      '-y',
      '-i', inputPath,
      '-codec:a', 'libopus',
      '-b:a', '128k',
      outputPath,
    ]);

    const stats = await stat(outputPath);
    return {
      path: outputPath,
      originalPath: inputPath,
      mimeType: 'audio/opus',
      sizeBytes: stats.size,
    };
  } catch (err) {
    logger.error('transcodeAudio failed', { inputPath, error: err.message });
    return null;
  }
}

/**
 * Transcode video to H.265 using NVENC (GPU) with CPU fallback.
 * @param {string} inputPath
 * @param {string} outputDir
 * @param {object} [options]
 * @returns {Promise<{path: string, mimeType: string, sizeBytes: number}|null>}
 */
export async function transcodeVideo(inputPath, outputDir, options = {}) {
  const baseName = path.basename(inputPath, path.extname(inputPath));
  const outputPath = path.join(outputDir, `${baseName}.mp4`);

  // Try NVENC first (GPU), fall back to libx265 (CPU).
  const codecs = ['hevc_nvenc', 'libx265'];

  for (const codec of codecs) {
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i', inputPath,
        '-codec:v', codec,
        '-codec:a', 'aac',
        '-b:a', '128k',
        outputPath,
      ]);

      const stats = await stat(outputPath);
      return {
        path: outputPath,
        mimeType: 'video/mp4',
        sizeBytes: stats.size,
      };
    } catch (err) {
      if (codec === 'hevc_nvenc') {
        logger.warn('NVENC unavailable, falling back to libx265', {
          inputPath,
          error: err.message,
        });
        continue;
      }
      logger.error('transcodeVideo failed', { inputPath, codec, error: err.message });
      return null;
    }
  }

  return null;
}

/**
 * Generate video derivatives: 720p, 480p, thumbnail, and optional HLS segments.
 * @param {string} inputPath
 * @param {string} hash
 * @param {string} outputDir
 * @returns {Promise<{derivatives: {720p: string, 480p: string, thumb: string, hls: string|null}}|null>}
 */
export async function generateVideoDerivatives(inputPath, hash, outputDir) {
  try {
    const probe = await probeMedia(inputPath);
    const duration = probe?.duration ?? 0;

    const p720 = path.join(outputDir, `${hash}_720p.mp4`);
    const p480 = path.join(outputDir, `${hash}_480p.mp4`);
    const thumb = path.join(outputDir, `${hash}_thumb.webp`);

    // 720p variant
    await execFileAsync('ffmpeg', [
      '-y',
      '-i', inputPath,
      '-vf', 'scale=-2:720',
      '-codec:v', 'libx265',
      '-codec:a', 'aac',
      '-b:a', '128k',
      p720,
    ]);

    // 480p variant
    await execFileAsync('ffmpeg', [
      '-y',
      '-i', inputPath,
      '-vf', 'scale=-2:480',
      '-codec:v', 'libx265',
      '-codec:a', 'aac',
      '-b:a', '128k',
      p480,
    ]);

    // Thumbnail — first frame at 320px wide as WebP
    await execFileAsync('ffmpeg', [
      '-y',
      '-i', inputPath,
      '-vframes', '1',
      '-vf', 'scale=320:-2',
      '-codec:v', 'libwebp',
      thumb,
    ]);

    // HLS segments for videos longer than 60 seconds
    let hlsPath = null;
    if (duration > 60) {
      const hlsDir = path.join(outputDir, `${hash}_hls`);
      // Ensure the HLS directory exists via mkdir
      await execFileAsync('mkdir', ['-p', hlsDir]);

      const hlsPlaylist = path.join(hlsDir, 'playlist.m3u8');
      await execFileAsync('ffmpeg', [
        '-y',
        '-i', inputPath,
        '-codec:v', 'libx265',
        '-codec:a', 'aac',
        '-b:a', '128k',
        '-hls_time', '10',
        '-hls_playlist_type', 'vod',
        '-hls_segment_filename', path.join(hlsDir, 'segment_%03d.ts'),
        hlsPlaylist,
      ]);

      hlsPath = hlsPlaylist;
    }

    return {
      derivatives: {
        '720p': p720,
        '480p': p480,
        thumb,
        hls: hlsPath,
      },
    };
  } catch (err) {
    logger.error('generateVideoDerivatives failed', { inputPath, error: err.message });
    return null;
  }
}

/**
 * Estimate transcoded output size based on MIME type.
 * @param {string} mimeType
 * @param {number} originalSizeBytes
 * @returns {Promise<number|null>}
 */
async function estimateTranscodedSize(mimeType, originalSizeBytes) {
  try {
    if (!mimeType || !originalSizeBytes || originalSizeBytes <= 0) {
      return null;
    }

    const category = mimeType.split('/')[0];

    switch (category) {
      case 'image':
        // WebP typically saves ~30% over JPEG/PNG
        return Math.round(originalSizeBytes * 0.7);

      case 'audio': {
        // Estimate duration from original size assuming ~256kbps source average
        const estimatedDurationSec = (originalSizeBytes * 8) / (256 * 1000);
        // 128kbps Opus output
        const outputBits = 128 * 1000 * estimatedDurationSec;
        return Math.round(outputBits / 8);
      }

      case 'video':
        // H.265 typically saves ~40% over H.264/source
        return Math.round(originalSizeBytes * 0.6);

      default:
        return null;
    }
  } catch (err) {
    logger.error('estimateTranscodedSize failed', { mimeType, error: err.message });
    return null;
  }
}
