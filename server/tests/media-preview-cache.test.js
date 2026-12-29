/**
 * Stream cache policy: bytes that depend on the viewer (signed-out
 * preview, priced preview, owner/licensee/follower full file) are
 * never stored; the only shared-cacheable answer is short-lived.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import { sendRangedBuffer, sliceAnonymousPreview, slicePreviewWindow } from "../lib/media-preview-window.js";
import { probeAudioEvidence, resolveAudioDurationSec } from "../lib/artifact-transcoder.js";
import createMediaRouter from "../routes/media.js";
import { createMediaDTU } from "../lib/media-dtu.js";

// MPEG-1 layer 3, 128 kbps, 44.1 kHz: 417-byte frames.
const mp3 = (frames) => Buffer.concat(Array.from({ length: frames }, () => {
  const f = Buffer.alloc(417); f[0] = 0xff; f[1] = 0xfb; f[2] = 0x90; return f;
}));

function fakeRes() {
  const r = { statusCode: null, headers: {}, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.set = (h) => { Object.assign(r.headers, h); return r; };
  r.json = (j) => { r.body = j; return r; };
  r.end = (b) => { r.body = b; return r; };
  return r;
}

describe("sendRangedBuffer cache policy", () => {
  it("private answers are no-store, including range and 416 answers", () => {
    for (const range of [undefined, "bytes=0-9", "bytes=9999-"]) {
      const res = fakeRes();
      sendRangedBuffer(res, Buffer.alloc(100), "audio/mpeg", range, { privateCache: true });
      assert.equal(res.headers["Cache-Control"], "private, no-store", String(range));
    }
  });

  it("shared answers are minutes, not a day", () => {
    const res = fakeRes();
    sendRangedBuffer(res, Buffer.alloc(100), "audio/mpeg", undefined, {});
    assert.match(res.headers["Cache-Control"], /s-maxage=300\b/);
    assert.doesNotMatch(res.headers["Cache-Control"], /86400|max-age=[0-9]{5,}/);
  });
});

describe("anonymous preview cut", () => {
  it("mp3 with known duration is cut to the first 30 s of bytes", () => {
    const full = Buffer.alloc(1_000_000, 7);
    const { buffer, method } = sliceAnonymousPreview(full, { duration: 100, mediaType: "audio" });
    assert.equal(method, "duration");
    assert.equal(buffer.length, 300_000);
  });

  it("a declared duration shorter than the header says does not give the whole file", () => {
    const full = mp3(2000); // 834,000 bytes at 128 kbps = 52.125 s
    const { buffer } = sliceAnonymousPreview(full, {
      duration: 20, mediaType: "audio", mimeType: "audio/mpeg",
    });
    assert.ok(buffer.length < full.length, "whole file must not be served");
    assert.ok(buffer.length <= 480_000, `30 s at 128 kbps, got ${buffer.length}`);
  });

  it("a declared bitrate cannot raise the preview past the byte ceiling", () => {
    const full = Buffer.alloc(5_000_000, 7);
    const { buffer } = sliceAnonymousPreview(full, {
      bitrate: 100_000_000, mediaType: "audio",
    });
    assert.ok(buffer.length <= (30 * 512_000) / 8, `ceiling, got ${buffer.length}`);
  });

  it("an mp4 header duration wins over a shorter declared duration", () => {
    // Minimal MP4: ftyp + moov/mvhd (timescale 1000, duration 120 s) + mdat filler.
    const mvhd = Buffer.alloc(32);
    mvhd.writeUInt32BE(32, 0); mvhd.write("mvhd", 4);
    mvhd.writeUInt32BE(1000, 20); mvhd.writeUInt32BE(120_000, 24);
    const moov = Buffer.alloc(8); moov.writeUInt32BE(40, 0); moov.write("moov", 4);
    const ftyp = Buffer.alloc(16); ftyp.writeUInt32BE(16, 0); ftyp.write("ftypisom", 4);
    const mdat = Buffer.alloc(8 + 2_400_000, 3);
    mdat.writeUInt32BE(mdat.length, 0); mdat.write("mdat", 4);
    const full = Buffer.concat([ftyp, moov, mvhd, mdat]);
    const { buffer } = sliceAnonymousPreview(full, {
      duration: 20, mediaType: "video", mimeType: "video/mp4",
    });
    assert.ok(buffer.length < full.length / 2, `header cut, got ${buffer.length} of ${full.length}`);
  });

  it("priced preview window is cut by the header, not a lying declared duration", () => {
    const full = mp3(2000); // 52.125 s
    const preview = slicePreviewWindow(full, {
      previewStart: 0, previewDuration: 10, duration: 11,
      mediaType: "audio", mimeType: "audio/mpeg",
    });
    assert.ok(preview && preview.length <= 160_000, `10 s at 128 kbps, got ${preview?.length}`);
  });

  it("upload duration resolution probes the header before trusting the declared value", async () => {
    const sec = await resolveAudioDurationSec({
      declared: 20, buffer: mp3(2000), mimeType: "audio/mpeg",
    });
    assert.ok(Math.abs(sec - (2000 * 1152) / 44100) < 0.01, `probed duration, got ${sec}`);
  });
});

describe("viewer-dependent media answers are not stored", () => {
  let server; let port; let mediaId;
  before(async () => {
    const STATE = {};
    const { mediaDTU } = createMediaDTU(STATE, {
      authorId: "owner-1", title: "Cache Pin", mediaType: "audio",
      mimeType: "audio/mpeg", fileSize: 12345, privacy: "public",
    });
    mediaId = mediaDTU.id;
    const app = express();
    app.use(express.json());
    app.use("/api/media", createMediaRouter({ STATE }));
    app.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ ok: false }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    port = server.address().port;
  });
  after(async () => { await new Promise((r) => server.close(r)); });

  it("GET /:id, GET /feed, and the stream metadata fallback carry no-store + Vary", async () => {
    for (const p of [`/api/media/${mediaId}`, "/api/media/feed?tab=trending", `/api/media/${mediaId}/stream`]) {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      assert.equal(res.status, 200, p);
      assert.equal(res.headers.get("cache-control"), "private, no-store", p);
      assert.match(res.headers.get("vary") || "", /Authorization/, p);
      await res.text();
    }
  });
});

describe("lying container headers do not widen the preview", () => {
  const wav = ({ sampleRate = 8000, channels = 1, bits = 8, blockAlign, byteRate, dataBytes }) => {
    const block = blockAlign ?? channels * Math.ceil(bits / 8);
    const buf = Buffer.alloc(44 + dataBytes);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write("WAVE", 8);
    buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(channels, 22); buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(byteRate ?? sampleRate * block, 28);
    buf.writeUInt16LE(block, 32); buf.writeUInt16LE(bits, 34);
    buf.write("data", 36); buf.writeUInt32LE(dataBytes, 40);
    return buf;
  };
  const box = (type, payload) => {
    const b = Buffer.alloc(8 + payload.length);
    b.writeUInt32BE(b.length, 0); b.write(type, 4); payload.copy(b, 8); return b;
  };
  const mvhd = (timescale, duration) => {
    const p = Buffer.alloc(24); p.writeUInt32BE(timescale, 12); p.writeUInt32BE(duration, 16);
    return box("mvhd", p);
  };
  const tkhd = (duration) => {
    const p = Buffer.alloc(24); p.writeUInt32BE(duration, 20); return box("tkhd", p);
  };
  const mdhd = (timescale, duration) => {
    const p = Buffer.alloc(24); p.writeUInt32BE(timescale, 12); p.writeUInt32BE(duration, 16);
    return box("mdhd", p);
  };
  const hdlr = (kind) => {
    const p = Buffer.alloc(12); p.write(kind, 8); return box("hdlr", p);
  };
  const stts = (entries) => {
    const p = Buffer.alloc(8 + entries.length * 8);
    p.writeUInt32BE(entries.length, 4);
    entries.forEach(([count, delta], idx) => {
      p.writeUInt32BE(count, 8 + idx * 8); p.writeUInt32BE(delta, 12 + idx * 8);
    });
    return box("stts", p);
  };
  const mp4 = ({ movie = [1000, 10_000], track = null, filler = 2_400_000 } = {}) => {
    const ftyp = box("ftyp", Buffer.from("isom0000isom"));
    const parts = [];
    if (movie) parts.push(mvhd(movie[0], movie[1]));
    if (track) {
      const mdiaParts = [];
      if (track.mdhd) mdiaParts.push(mdhd(track.mdhd[0], track.mdhd[1]));
      if (track.hdlr) mdiaParts.push(hdlr(track.hdlr));
      if (track.stts) mdiaParts.push(box("minf", box("stbl", stts(track.stts))));
      const trakParts = [];
      if (track.tkhd != null) trakParts.push(tkhd(track.tkhd));
      trakParts.push(box("mdia", Buffer.concat(mdiaParts)));
      parts.push(box("trak", Buffer.concat(trakParts)));
    }
    return Buffer.concat([ftyp, box("moov", Buffer.concat(parts)),
      box("mdat", Buffer.alloc(filler, 3))]);
  };
  const frame = (byte2, size) => {
    const f = Buffer.alloc(size); f[0] = 0xff; f[1] = 0xfb; f[2] = byte2; return f;
  };

  it("WAV byteRate lying huge is rejected; the derived rate cuts the window", () => {
    const full = wav({ byteRate: 800_000, dataBytes: 960_000 }); // really 120 s at 8 kHz mono 8-bit
    const anon = sliceAnonymousPreview(full, { mediaType: "audio", mimeType: "audio/wav", duration: 120 });
    assert.ok(anon.buffer.length <= 240_100, `30 s of 8 kB/s, got ${anon.buffer.length}`);
    const priced = slicePreviewWindow(full, {
      previewStart: 0, previewDuration: 10, duration: 120, mediaType: "audio", mimeType: "audio/wav",
    });
    assert.ok(priced && priced.length <= 80_100, `10 s window, got ${priced?.length}`);
  });

  it("WAV blockAlign inconsistent with channels/bits is rejected", () => {
    // Claims 16-byte frames at 8 kHz (byteRate agrees with blockAlign),
    // but 1 channel x 8 bits is a 1-byte frame: really 120 s, not 7.5 s.
    const full = wav({ blockAlign: 16, byteRate: 128_000, dataBytes: 960_000 });
    const anon = sliceAnonymousPreview(full, { mediaType: "audio", mimeType: "audio/wav", duration: 120 });
    assert.ok(anon.buffer.length < full.length / 2, `not whole/short-claim cut, got ${anon.buffer.length}`);
  });

  it("the longer of probed and stored duration cuts the preview", () => {
    const full = mp3(2000); // probed 52 s, stored claims 200 s
    const anon = sliceAnonymousPreview(full, { duration: 200, mediaType: "audio", mimeType: "audio/mpeg" });
    assert.ok(anon.buffer.length <= 130_000, `30/200 of file, got ${anon.buffer.length}`);
    const priced = slicePreviewWindow(full, {
      previewStart: 0, previewDuration: 10, duration: 200, mediaType: "audio", mimeType: "audio/mpeg",
    });
    assert.ok(priced && priced.length <= 45_000, `10/200 of file, got ${priced?.length}`);
  });

  it("header-short whole-file answers still sit under the byte ceiling", () => {
    const full = mp4({ movie: [1000, 4000], filler: 10_000_000 }); // mvhd claims 4 s
    const anon = sliceAnonymousPreview(full, { mediaType: "video", mimeType: "video/mp4" }, 5);
    assert.ok(anon.buffer.length <= (5 * 12_000_000) / 8, `ceiling, got ${anon.buffer.length}`);
    // Hi-res WAV that really is 20 s: exact, but whole-file still capped.
    const hiRes = wav({ sampleRate: 48000, channels: 2, bits: 16, dataBytes: 192_000 * 20 });
    const wavAnon = sliceAnonymousPreview(hiRes, { mediaType: "audio", mimeType: "audio/wav" });
    assert.ok(wavAnon.buffer.length <= (30 * 512_000) / 8 + 44, `wav ceiling, got ${wavAnon.buffer.length}`);
  });

  it("MP4 track headers cross-check a lying mvhd (tkhd/mdhd/stts)", () => {
    const variants = [
      { tkhd: 120_000, mdhd: [1000, 120_000], hdlr: "vide", stts: [[3600, 33]] },
      { tkhd: 10_000, mdhd: [90_000, 120 * 90_000], hdlr: "vide" },
      { tkhd: 10_000, mdhd: [1000, 10_000], hdlr: "vide", stts: [[120_000, 1]] },
    ];
    for (const track of variants) {
      const full = mp4({ track }); // mvhd claims 10 s, track says 120 s
      const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "video", mimeType: "video/mp4" });
      assert.ok(anon.buffer.length <= full.length / 3, `track cut, got ${anon.buffer.length} of ${full.length}`);
    }
    const noMvhd = mp4({ movie: null, track: variants[0] });
    const anon = sliceAnonymousPreview(noMvhd, { duration: 10, mediaType: "video", mimeType: "video/mp4" });
    assert.ok(anon.buffer.length <= noMvhd.length / 3, `no-mvhd track cut, got ${anon.buffer.length}`);
  });

  it("MP3 duration scans frames, not the first frame's bitrate", async () => {
    // One 320 kbps frame, then 2000 frames at 32 kbps: really ~52 s.
    const full = Buffer.concat([frame(0xe0, 1044), ...Array.from({ length: 2000 }, () => frame(0x10, 104))]);
    const anon = sliceAnonymousPreview(full, { mediaType: "audio", mimeType: "audio/mpeg" });
    assert.ok(anon.buffer.length <= 130_000, `30 s of scanned frames, got ${anon.buffer.length} of ${full.length}`);
    const sec = await resolveAudioDurationSec({ declared: 5, buffer: full, mimeType: "audio/mpeg" });
    assert.ok(sec > 50, `scanned duration, got ${sec}`);
  });

  it("MP3 Xing frame count is cross-checked against the scan both ways", async () => {
    const xingFrame = (framesClaimed) => {
      const f = frame(0x90, 417);
      f.write("Xing", 36); f.writeUInt32BE(3, 40); // flags: frames + bytes present
      f.writeUInt32BE(framesClaimed, 44); f.writeUInt32BE(417 * 200, 48);
      return f;
    };
    // Xing claims 10 frames; the scan finds 200 real ones (~5.2 s).
    const lyingShort = Buffer.concat([xingFrame(10), ...Array.from({ length: 199 }, () => frame(0x90, 417))]);
    const secShort = await resolveAudioDurationSec({ buffer: lyingShort, mimeType: "audio/mpeg" });
    assert.ok(secShort > 5, `scan beats short Xing, got ${secShort}`);
    // Xing claims 10000 frames in a 200-frame file: the longer claim
    // shrinks the preview, so it is honoured as an upper bound.
    const lyingLong = Buffer.concat([xingFrame(10_000), ...Array.from({ length: 199 }, () => frame(0x90, 417))]);
    const anon = sliceAnonymousPreview(lyingLong, { mediaType: "audio", mimeType: "audio/mpeg" });
    assert.ok(anon.buffer.length < lyingLong.length / 4, `long Xing shrinks preview, got ${anon.buffer.length}`);
  });

  it("mediaType/mime mismatch uses the stricter ceiling", () => {
    // Declared video, mime says audio, bytes unknown: audio ceiling.
    const unknown = Buffer.alloc(10_000_000, 7);
    const a = sliceAnonymousPreview(unknown, { mediaType: "video", mimeType: "audio/mpeg", bitrate: 100_000_000 });
    assert.ok(a.buffer.length <= (30 * 512_000) / 8, `audio ceiling, got ${a.buffer.length}`);
    // Declared video, bytes are an audio-only MP4 claiming 10 s.
    const audioMp4 = mp4({
      track: { tkhd: 10_000, mdhd: [1000, 10_000], hdlr: "soun" }, filler: 10_000_000,
    });
    const b = sliceAnonymousPreview(audioMp4, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(b.buffer.length <= (30 * 512_000) / 8, `sniffed-audio ceiling, got ${b.buffer.length}`);
    // Declared audio, bytes are video MP4 claiming 10 s: declared (stricter) wins.
    const videoMp4 = mp4({
      track: { tkhd: 10_000, mdhd: [1000, 10_000], hdlr: "vide" }, filler: 10_000_000,
    });
    const c = sliceAnonymousPreview(videoMp4, { mediaType: "audio", mimeType: "video/mp4" });
    assert.ok(c.buffer.length <= (30 * 512_000) / 8, `declared-audio ceiling, got ${c.buffer.length}`);
    // MP3 bytes labelled video: sniffed audio ceiling on the priced window.
    const priced = slicePreviewWindow(mp3(20000), {
      previewStart: 0, previewDuration: 30, duration: 31, mediaType: "video", mimeType: "video/mp4",
    });
    assert.ok(priced && priced.length <= (30 * 512_000) / 8, `priced audio ceiling, got ${priced?.length}`);
  });
});


describe("author list and thumbnail/manifest answers are not stored", () => {
  let server; let port; let mediaId;
  before(async () => {
    const STATE = {};
    const { mediaDTU } = createMediaDTU(STATE, {
      authorId: "owner-1", title: "Cache Pin 2", mediaType: "audio",
      mimeType: "audio/mpeg", fileSize: 12345, privacy: "public",
    });
    mediaId = mediaDTU.id;
    const app = express();
    app.use(express.json());
    app.use("/api/media", createMediaRouter({ STATE }));
    app.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ ok: false }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    port = server.address().port;
  });
  after(async () => { await new Promise((r) => server.close(r)); });

  it("author list, thumbnail (incl. 404), and manifest errors carry no-store + Vary", async () => {
    const cases = [
      "/api/media/author/owner-1",
      `/api/media/${mediaId}/thumbnail`,
      `/api/media/${mediaId}/manifest.m3u8`,
      "/api/media/nope/thumbnail",
      "/api/media/nope/manifest.m3u8",
    ];
    for (const p of cases) {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      assert.equal(res.headers.get("cache-control"), "private, no-store", `${p} -> ${res.status}`);
      assert.match(res.headers.get("vary") || "", /Authorization/, p);
      assert.match(res.headers.get("vary") || "", /Cookie/, p);
      await res.text();
    }
  });
});

describe("consistent header lies do not widen the preview (pass 3)", () => {
  const wav = ({ sampleRate = 8000, channels = 1, bits = 8, dataBytes }) => {
    const block = channels * Math.ceil(bits / 8);
    const buf = Buffer.alloc(44 + dataBytes);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write("WAVE", 8);
    buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(channels, 22); buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * block, 28);
    buf.writeUInt16LE(block, 32); buf.writeUInt16LE(bits, 34);
    buf.write("data", 36); buf.writeUInt32LE(dataBytes, 40);
    return buf;
  };
  const box = (type, payload) => {
    const b = Buffer.alloc(8 + payload.length);
    b.writeUInt32BE(b.length, 0); b.write(type, 4); payload.copy(b, 8); return b;
  };
  const u32 = (...vals) => {
    const p = Buffer.alloc(vals.length * 4);
    vals.forEach((v, i) => p.writeUInt32BE(v, i * 4)); return p;
  };
  // Track whose headers claim 10 s but whose stts/stsz count 10000 AAC
  // frames (1024 samples each at 44.1 kHz = 232 s of audio).
  const mp4aTrack = ({ hdlrKind = "soun", sttsEntries = [[10000, 1]], sampleCount = 10000 } = {}) => {
    const mvhd = box("mvhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p; })());
    const tkhd = box("tkhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p; })());
    const mdhd = box("mdhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(44100, 12); p.writeUInt32BE(441000, 16); return p; })());
    const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write(hdlrKind, 8); return p; })());
    const mp4a = box("mp4a", (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16); p.writeUInt16BE(16, 18);
      p.writeUInt32BE(44100 * 65536, 24); return p;
    })());
    const stsd = box("stsd", Buffer.concat([u32(0, 1), mp4a]));
    const stts = box("stts", Buffer.concat([u32(0, sttsEntries.length),
      ...sttsEntries.map(([c, d]) => u32(c, d))]));
    const stsz = box("stsz", u32(0, 0, sampleCount));
    const stbl = box("stbl", Buffer.concat([stsd, stts, stsz]));
    const mdia = box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)]));
    const trak = box("trak", Buffer.concat([tkhd, mdia]));
    return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")),
      box("moov", Buffer.concat([mvhd, trak])), box("mdat", Buffer.alloc(4_000_000, 3))]);
  };

  it("WAV priced window cross-checks stored duration and sits under the ceiling", () => {
    // Consistent lie: 192 kHz stereo 32-bit over 120 s of 8 kB/s audio.
    const full = wav({ sampleRate: 192000, channels: 2, bits: 32, dataBytes: 960_000 });
    const priced = slicePreviewWindow(full, {
      previewStart: 0, previewDuration: 10, duration: 120, mediaType: "audio", mimeType: "audio/wav",
    });
    assert.ok(priced && priced.length <= (10 * 512_000) / 8 + 44, `ceiling, got ${priced?.length}`);
    assert.ok(priced.length <= 960_000 / 12 + 100, `stored fraction, got ${priced.length}`);
    // Implausible fmt (768 kHz, 64 channels, 64 bits) is not an exact layout.
    const absurd = wav({ sampleRate: 768000, channels: 64, bits: 64, dataBytes: 960_000 });
    const anon = sliceAnonymousPreview(absurd, { mediaType: "audio", mimeType: "audio/wav", duration: 120 });
    assert.ok(anon.buffer.length <= 240_100, `implausible wav cut by stored, got ${anon.buffer.length}`);
  });

  it("MP4 sample count x codec frame samples floors the duration", () => {
    const full = mp4aTrack({});
    const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "audio", mimeType: "audio/mp4" });
    assert.ok(anon.buffer.length <= full.length / 5, `232 s floor cut, got ${anon.buffer.length} of ${full.length}`);
    // stsz count alone (stts delta/count small) also floors it.
    const stszOnly = mp4aTrack({ sttsEntries: [[10, 1024]], sampleCount: 10000 });
    const anon2 = sliceAnonymousPreview(stszOnly, { duration: 10, mediaType: "audio", mimeType: "audio/mp4" });
    assert.ok(anon2.buffer.length <= stszOnly.length / 5, `stsz floor cut, got ${anon2.buffer.length}`);
  });

  it("stsd mp4a kind beats a lying vide hdlr for the ceiling", () => {
    const full = mp4aTrack({ hdlrKind: "vide", sttsEntries: [[430, 1024]], sampleCount: 430 });
    const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "video", mimeType: "video/mp4" });
    assert.ok(anon.buffer.length <= (30 * 512_000) / 8, `audio ceiling, got ${anon.buffer.length}`);
  });

  it("fragmented MP4 moof/trun samples are probed", () => {
    // moov claims nothing (mvhd/mdhd 0); 20 fragments x 500 AAC samples
    // of 1024 units at 44.1 kHz = 232 s, trun carries the durations.
    const mvhd = box("mvhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); return p; })());
    const tkhd = box("tkhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); return p; })());
    const mdhd = box("mdhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(44100, 12); return p; })());
    const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write("soun", 8); return p; })());
    const mp4a = box("mp4a", (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16); p.writeUInt32BE(44100 * 65536, 24); return p;
    })());
    const stbl = box("stbl", box("stsd", Buffer.concat([u32(0, 1), mp4a])));
    const trak = box("trak", Buffer.concat([tkhd,
      box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)]))]));
    const trex = box("trex", u32(0, 1, 1, 1024, 0, 0));
    const moov = box("moov", Buffer.concat([mvhd, trak, box("mvex", trex)]));
    const frags = [];
    for (let f = 0; f < 20; f++) {
      const tfhd = box("tfhd", u32(0x020000, 1)); // default-base-is-moof, track 1
      const tfdt = box("tfdt", u32(0, f * 500 * 1024));
      const trunPayload = [u32(0x000100, 500)]; // sample-duration present
      for (let s = 0; s < 500; s++) trunPayload.push(u32(1024));
      const trun = box("trun", Buffer.concat(trunPayload));
      frags.push(box("moof", box("traf", Buffer.concat([tfhd, tfdt, trun]))));
      frags.push(box("mdat", Buffer.alloc(100_000, 5)));
    }
    const full = Buffer.concat([box("ftyp", Buffer.from("isom0000isom")), moov, ...frags]);
    const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "audio", mimeType: "audio/mp4" });
    assert.ok(anon.buffer.length <= full.length / 5, `fMP4 cut, got ${anon.buffer.length} of ${full.length}`);
    const priced = slicePreviewWindow(full, {
      previewStart: 0, previewDuration: 10, duration: 10, mediaType: "audio", mimeType: "audio/mp4",
    });
    assert.ok(priced && priced.length <= full.length / 10, `fMP4 priced cut, got ${priced?.length}`);
  });

  it("FLAC labelled video gets the audio ceiling and its STREAMINFO duration", async () => {
    // fLaC + STREAMINFO: 44.1 kHz, total samples = 232 s worth.
    const streaminfo = Buffer.alloc(34);
    const rate = 44100; const total = rate * 232;
    streaminfo[10] = rate >> 12; streaminfo[11] = (rate >> 4) & 0xff;
    streaminfo[12] = ((rate & 0xf) << 4) | 0x2; // channels-1=1 (stereo), bps-1 top bits
    streaminfo[13] = 0xf0 | Math.floor(total / 2 ** 32);
    streaminfo.writeUInt32BE(total % 2 ** 32, 14);
    const head = Buffer.concat([Buffer.from("fLaC"), Buffer.from([0x80, 0, 0, 34]), streaminfo]);
    const full = Buffer.concat([head, Buffer.alloc(4_000_000, 9)]);
    const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "video", mimeType: "video/mp4" });
    assert.ok(anon.buffer.length <= full.length / 5, `flac duration cut, got ${anon.buffer.length}`);
    const sec = await resolveAudioDurationSec({ declared: 10, buffer: full, mimeType: "video/mp4" });
    assert.ok(Math.abs(sec - 232) < 1, `flac probed duration, got ${sec}`);
  });

  it("MP2 frames are scanned, not trusted to the declared duration", async () => {
    // MPEG-1 Layer II, 128 kbps, 44.1 kHz: 417-byte frames, 1152 samples.
    const frame = () => { const f = Buffer.alloc(417); f[0] = 0xff; f[1] = 0xfd; f[2] = 0x80; return f; };
    const full = Buffer.concat(Array.from({ length: 4000 }, frame)); // ~104 s
    const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "video", mimeType: "video/mp4" });
    assert.ok(anon.buffer.length <= full.length / 3, `mp2 cut, got ${anon.buffer.length} of ${full.length}`);
    const sec = await resolveAudioDurationSec({ declared: 10, buffer: full, mimeType: "video/mp4" });
    assert.ok(sec > 100, `mp2 probed duration, got ${sec}`);
  });


  it("WebM audio-only tracks get the audio ceiling; block timestamps floor duration", () => {
    // Minimal EBML: Info Duration claims 10 s, one audio track, cluster
    // block timestamps run to 232 s.
    const vint = (len) => { const b = Buffer.alloc(1); b[0] = 0x80 | len; return b; };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uint = (id, v) => el(id, Buffer.from([v]));
    const track = el("ae", Buffer.concat([
      uint("d7", 1), uint("83", 2), el("86", Buffer.from("A_OPUS")),
    ]));
    const tracks = Buffer.concat([Buffer.from("1654ae6b", "hex"), vint(track.length), track]);
    const info = el("1549a966", Buffer.concat([
      el("2ad7b1", Buffer.from([0x0f, 0x42, 0x40])), // TimestampScale 1,000,000 ns
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(10000); return b; })()),
    ]));
    const clusterAt = (ts) => {
      const block = Buffer.concat([Buffer.from([0x81]), (() => { const b = Buffer.alloc(2); b.writeInt16BE(0); return b; })(), Buffer.from([0x80]), Buffer.alloc(64, 1)]);
      const tsEl = el("e7", (() => { const b = Buffer.alloc(4); b.writeUInt32BE(ts); return b; })());
      const sb = Buffer.concat([Buffer.from("a3", "hex"), vint(block.length), block]);
      const payload = Buffer.concat([tsEl, sb]);
      return Buffer.concat([Buffer.from("1f43b675", "hex"), vint(payload.length), payload]);
    };
    const ebmlHead = el("1a45dfa3", el("4286", Buffer.from([1])));
    const segmentPayload = Buffer.concat([info, tracks, clusterAt(0), clusterAt(232000)]);
    const segHead = Buffer.concat([Buffer.from("18538067", "hex"), Buffer.from([0xff])]); // unknown size
    const voidEl = Buffer.concat([Buffer.from([0xec, 0x10, 0x3d, 0x09, 0x00]), Buffer.alloc(4_000_000, 4)]);
    const full = Buffer.concat([ebmlHead, segHead, segmentPayload, voidEl]);
    const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "video", mimeType: "video/webm" });
    assert.ok(anon.buffer.length <= (30 * 512_000) / 8, `webm audio ceiling, got ${anon.buffer.length}`);
    assert.ok(anon.buffer.length <= full.length / 5, `webm block-timestamp cut, got ${anon.buffer.length}`);
  });

  it("anonymous preview with no stored duration never returns the whole file", () => {
    // Header claims 4 s and the file fits under the ceiling: still not whole.
    const mvhd = Buffer.alloc(32);
    mvhd.writeUInt32BE(32, 0); mvhd.write("mvhd", 4);
    mvhd.writeUInt32BE(1000, 20); mvhd.writeUInt32BE(4000, 24);
    const moov = Buffer.alloc(8); moov.writeUInt32BE(40, 0); moov.write("moov", 4);
    const ftyp = Buffer.alloc(16); ftyp.writeUInt32BE(16, 0); ftyp.write("ftypisom", 4);
    const mdat = Buffer.alloc(8 + 1_000_000, 3);
    mdat.writeUInt32BE(mdat.length, 0); mdat.write("mdat", 4);
    const claimed = Buffer.concat([ftyp, moov, mvhd, mdat]);
    const a = sliceAnonymousPreview(claimed, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(a.buffer.length < claimed.length, `not whole, got ${a.buffer.length}`);
    // Unknown bytes, no duration at all: the fallback estimate is
    // the bound (here the whole file fits under it), never len-1.
    const unknown = Buffer.alloc(300_000, 7);
    const b = sliceAnonymousPreview(unknown, { mediaType: "audio" });
    assert.ok(b.buffer.length <= (30 * 128_000) / 8, `fallback bound, got ${b.buffer.length}`);
    assert.notEqual(b.buffer.length, unknown.length - 1, "not a len-1 token");
    // A stored short duration is not independent corroboration of an
    // mvhd-only claim (it was derived from that claim): still bounded.
    const c = sliceAnonymousPreview(claimed, { duration: 4, mediaType: "video", mimeType: "video/mp4" });
    assert.ok(c.buffer.length <= (4 * 1_000_000) / 8, `stored claim not corroboration, got ${c.buffer.length}`);
    // Corroborated short evidence (MP3 frame scan) + stored duration
    // may still serve the whole short file.
    const shortMp3 = mp3(200); // ~5.2 s of scanned frames
    const d = sliceAnonymousPreview(shortMp3, { duration: 5, mediaType: "audio", mimeType: "audio/mpeg" });
    assert.equal(d.buffer.length, shortMp3.length);
  });
});

describe("comments are gated and comments/metrics/constants carry cache headers", () => {
  let server; let port; let publicId; let privateId;
  before(async () => {
    const STATE = {};
    publicId = createMediaDTU(STATE, {
      authorId: "owner-1", title: "Public", mediaType: "audio",
      mimeType: "audio/mpeg", fileSize: 1, privacy: "public",
    }).mediaDTU.id;
    privateId = createMediaDTU(STATE, {
      authorId: "owner-1", title: "Private", mediaType: "audio",
      mimeType: "audio/mpeg", fileSize: 1, privacy: "private",
    }).mediaDTU.id;
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (req.headers["x-user"]) req.user = { id: req.headers["x-user"] };
      next();
    });
    app.use("/api/media", createMediaRouter({ STATE }));
    app.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ ok: false }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    port = server.address().port;
  });
  after(async () => { await new Promise((r) => server.close(r)); });
  const call = (path, opts = {}) => fetch(`http://127.0.0.1:${port}${path}`, opts);

  it("anonymous and strangers cannot read or post private comments; owner can", async () => {
    const post = (id, user) => call(`/api/media/${id}/comment`, {
      method: "POST", headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) },
      body: JSON.stringify({ text: "secret note" }),
    });
    assert.equal((await post(privateId, "owner-1")).status, 201);
    const anon = await call(`/api/media/${privateId}/comments`);
    assert.ok([401, 404].includes(anon.status), `anon private comments ${anon.status}`);
    assert.doesNotMatch(await anon.text(), /secret note/);
    const stranger = await call(`/api/media/${privateId}/comments`, { headers: { "x-user": "stranger" } });
    assert.ok([401, 404].includes(stranger.status), `stranger private comments ${stranger.status}`);
    assert.doesNotMatch(await stranger.text(), /secret note/);
    assert.ok([401, 404].includes((await post(privateId, "stranger")).status));
    const owner = await call(`/api/media/${privateId}/comments`, { headers: { "x-user": "owner-1" } });
    assert.equal(owner.status, 200);
    assert.match(await owner.text(), /secret note/);
    const pub = await call(`/api/media/${publicId}/comments`);
    assert.equal(pub.status, 200);
    await pub.text();
  });

  it("comments, metrics, and constants answers carry cache headers", async () => {
    const comments = await call(`/api/media/${publicId}/comments`);
    assert.equal(comments.headers.get("cache-control"), "private, no-store");
    assert.match(comments.headers.get("vary") || "", /Authorization/);
    await comments.text();
    const denied = await call(`/api/media/${privateId}/comments`);
    assert.equal(denied.headers.get("cache-control"), "private, no-store");
    await denied.text();
    const metrics = await call("/api/media/metrics");
    assert.equal(metrics.status, 200);
    assert.equal(metrics.headers.get("cache-control"), "private, no-store");
    assert.match(metrics.headers.get("vary") || "", /Cookie/);
    await metrics.text();
    const constants = await call("/api/media/constants");
    assert.equal(constants.status, 200);
    assert.match(constants.headers.get("cache-control") || "", /max-age=\d+/);
    await constants.text();
  });
});

describe("sample/byte evidence beats short stored claims (pass 4)", () => {
  const box = (type, payload) => {
    const b = Buffer.alloc(8 + payload.length);
    b.writeUInt32BE(b.length, 0); b.write(type, 4); payload.copy(b, 8); return b;
  };
  const u32 = (...vals) => {
    const p = Buffer.alloc(vals.length * 4);
    vals.forEach((v, i) => p.writeUInt32BE(v >>> 0, i * 4)); return p;
  };
  // One track, headers claim 10 s. entries: stsd codecs; stsc maps
  // chunks to a description; sample evidence is what floors duration.
  const mp4Track = ({
    entries = [{ codec: "mp4a", rate: 44100 }], hdlrKind = "soun",
    stsc = null, chunks = 0, sttsEntries = [[430, 1024]], sampleCount = 430,
    stz2Count = null, timescale = 44100, filler = 4_000_000,
  } = {}) => {
    const mvhd = box("mvhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p; })());
    const tkhd = box("tkhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p; })());
    const mdhd = box("mdhd", (() => { const p = Buffer.alloc(24); p.writeUInt32BE(timescale, 12); p.writeUInt32BE(timescale * 10, 16); return p; })());
    const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write(hdlrKind, 8); return p; })());
    const entryBoxes = entries.map(({ codec, rate = 44100 }) => box(codec, (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16); p.writeUInt16BE(16, 18);
      p.writeUInt32BE(rate * 65536, 24); return p;
    })()));
    const stsd = box("stsd", Buffer.concat([u32(0, entries.length), ...entryBoxes]));
    const stts = box("stts", Buffer.concat([u32(0, sttsEntries.length),
      ...sttsEntries.map(([c, d]) => u32(c, d))]));
    const parts = [stsd, stts];
    if (stz2Count != null) {
      const p = Buffer.alloc(12); p[7] = 4; p.writeUInt32BE(stz2Count, 8);
      parts.push(box("stz2", p));
    } else if (sampleCount != null) {
      parts.push(box("stsz", u32(0, 0, sampleCount)));
    }
    if (stsc) {
      parts.push(box("stsc", Buffer.concat([u32(0, stsc.length),
        ...stsc.map(([f, s, d]) => u32(f, s, d))])));
    }
    if (chunks > 0) {
      parts.push(box("stco", Buffer.concat([u32(0, chunks),
        ...Array.from({ length: chunks }, (_, k) => u32(1000 + k))])));
    }
    const trak = box("trak", Buffer.concat([tkhd,
      box("mdia", Buffer.concat([mdhd, hdlr, box("minf", box("stbl", Buffer.concat(parts)))]))]));
    return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")),
      box("moov", Buffer.concat([mvhd, trak])), box("mdat", Buffer.alloc(filler, 3))]);
  };
  const anonAudio = (full, extra = {}) => sliceAnonymousPreview(full, {
    duration: 10, mediaType: "audio", mimeType: "audio/mp4", ...extra,
  }).buffer;
  // Real Vorbis/Opus header packet shapes. Vorbis setup is a real
  // bitstream (codebooks/time/floor/residue/mapping/modes, LSB-first)
  // so mode/blocksize accounting reads it the way a decoder would;
  // `modes` are blockflags (0 = blocksize0, 1 = blocksize1).
  const vorbisIdPacket = ({ channels = 2, rate = 44100, block0 = 8, block1 = 11 } = {}) => {
    const p = Buffer.alloc(30); p[0] = 1; p.write("vorbis", 1);
    p[11] = channels; p.writeUInt32LE(rate, 12);
    p[28] = (block1 << 4) | block0; p[29] = 1; return p;
  };
  const vorbisCommentPacket = () => {
    const p = Buffer.alloc(16); p[0] = 3; p.write("vorbis", 1); p[15] = 1; return p;
  };
  const vorbisSetupPacket = ({ modes = [0, 1], codebooks = 1 } = {}) => {
    const bits = [];
    const put = (value, count) => {
      for (let k = 0; k < count; k++) bits.push((value >> k) & 1);
    };
    put(codebooks - 1, 8);
    for (let c = 0; c < codebooks; c++) {
      put(0x564342, 24); put(1, 16); put(2, 24); // sync, dimensions, entries
      put(0, 1); put(0, 1); put(0, 5); put(0, 5); // ordered, sparse, lengths
      put(0, 4); // lookup type 0
    }
    put(0, 6); put(0, 16); // one time config
    put(0, 6); put(1, 16); // one floor, type 1
    put(0, 5); put(0, 2); put(4, 4); // partitions, multiplier-1, rangebits
    put(0, 6); put(0, 16); // one residue, type 0
    put(0, 24); put(0, 24); put(0, 24); put(0, 6); put(0, 8);
    put(0, 3); put(0, 1); // cascade: no books
    put(0, 6); put(0, 16); // one mapping, type 0
    put(0, 1); put(0, 1); put(0, 2); // submaps, coupling, reserved
    put(0, 8); put(0, 8); put(0, 8); // time, floor, residue numbers
    put(modes.length - 1, 6);
    for (const blockflag of modes) {
      put(blockflag, 1); put(0, 16); put(0, 16); put(0, 8);
    }
    put(1, 1); // framing
    const body = Buffer.alloc(Math.ceil(bits.length / 8));
    bits.forEach((bit, k) => { body[k >> 3] |= bit << (k & 7); });
    return Buffer.concat([Buffer.from([5]), Buffer.from("vorbis"), body]);
  };
  const opusHeadPacket = ({ preskip = 312 } = {}) => {
    const p = Buffer.alloc(19); p.write("OpusHead", 0);
    p[8] = 1; p[9] = 2; p.writeUInt16LE(preskip, 10);
    p.writeUInt32LE(48000, 12); return p;
  };
  const opusTagsPacket = () => {
    const p = Buffer.alloc(16); p.write("OpusTags", 0); return p;
  };

  it("stsd entries beyond the first + stsc mapping decide kind and floor", () => {
    // First entry avc1, but every chunk maps to description 2 (mp4a):
    // 10000 AAC frames = 232 s of audio, audio ceiling, whatever the
    // declared video label and stored 10 s say.
    const mapped = mp4Track({
      entries: [{ codec: "avc1" }, { codec: "mp4a" }],
      stsc: [[1, 1000, 2]], chunks: 10,
      sttsEntries: [[10000, 1]], sampleCount: 10000, hdlrKind: "vide",
    });
    const a = anonAudio(mapped, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(a.length <= mapped.length / 5, `stsc-mapped mp4a floor, got ${a.length}`);
    assert.ok(a.length <= (30 * 512_000) / 8, `audio ceiling, got ${a.length}`);
    // Entries [mp4a, avc1] mapped to the mp4a description: no provably
    // video sample exists, so a short stored claim gets the audio
    // ceiling, not the whole file under the video ceiling.
    const audioUsed = mp4Track({
      entries: [{ codec: "mp4a" }, { codec: "avc1" }],
      stsc: [[1, 43, 1]], chunks: 10, filler: 10_000_000, hdlrKind: "vide",
    });
    const b = anonAudio(audioUsed, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(b.length <= (30 * 512_000) / 8, `mapped-audio ceiling, got ${b.length}`);
    // No stsc at all: the mapping is ambiguous, so the strictest
    // entry (mp4a floor + audio kind) governs.
    const unmapped = mp4Track({
      entries: [{ codec: "avc1" }, { codec: "mp4a" }],
      sttsEntries: [[10000, 1]], sampleCount: 10000, hdlrKind: "vide",
    });
    const c = anonAudio(unmapped, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(c.length <= unmapped.length / 5, `ambiguous stsd strictest floor, got ${c.length}`);
  });

  it("stsc chunk totals and stz2 counts floor the sample count", () => {
    // stts/stsz claim 10 samples; stsc x stco say 10 chunks x 1000.
    const viaStsc = mp4Track({
      stsc: [[1, 1000, 1]], chunks: 10,
      sttsEntries: [[10, 1024]], sampleCount: 10,
    });
    assert.ok(anonAudio(viaStsc).length <= viaStsc.length / 5, "stsc sample total floors");
    // Compact sample-size box instead of stsz.
    const viaStz2 = mp4Track({
      sttsEntries: [[10, 1024]], sampleCount: null, stz2Count: 10000,
    });
    assert.ok(anonAudio(viaStz2).length <= viaStz2.length / 5, "stz2 sample count floors");
    // Raw PCM: one sample per sample is still a floor (10M / 44.1k).
    const pcm = mp4Track({
      entries: [{ codec: "sowt" }], sttsEntries: [[10, 44100]],
      sampleCount: 10_000_000, filler: 1_500_000,
    });
    assert.ok(anonAudio(pcm).length <= pcm.length / 5, "PCM sample count floors");
  });

  it("unknown audio codec gets a conservative floor and fallback, stored short or not", () => {
    const many = mp4Track({
      entries: [{ codec: "xxxx" }], sttsEntries: [[10000, 1]],
      sampleCount: 10000, filler: 1_500_000,
    });
    assert.ok(anonAudio(many).length <= (30 * 128_000) / 8,
      `unknown-codec floor/fallback, got ${anonAudio(many).length}`);
    // Few samples, short stored claim, file under the audio ceiling:
    // still not whole — the codec is unproven, so fallback binds.
    const few = mp4Track({
      entries: [{ codec: "xxxx" }], sttsEntries: [[10, 44100]],
      sampleCount: 10, filler: 1_500_000,
    });
    assert.ok(anonAudio(few).length <= (30 * 128_000) / 8,
      `unknown-codec fallback binds, got ${anonAudio(few).length}`);
    const priced = slicePreviewWindow(few, {
      previewStart: 0, previewDuration: 10, duration: 10,
      mediaType: "audio", mimeType: "audio/mp4",
    });
    assert.ok(priced && priced.length <= (10 * 128_000) / 8,
      `priced unknown-codec fallback, got ${priced?.length}`);
    // Implausible sample rate on a known codec: no floor can be
    // computed, so the short claim is unproven and fallback binds.
    const hiRate = mp4Track({
      entries: [{ codec: "mp4a", rate: 100 }], timescale: 768000,
      sttsEntries: [[10000, 1]], sampleCount: 10000, filler: 1_500_000,
    });
    assert.ok(anonAudio(hiRate).length <= (30 * 128_000) / 8,
      `implausible-rate fallback, got ${anonAudio(hiRate).length}`);
  });

  it("AIFF SSND bytes cross-check the COMM frame claim", async () => {
    const aiff = ({ commFrames, ssndBytes = null, form = "AIFF", compression = null }) => {
      const commPayload = Buffer.alloc(compression ? 22 : 18);
      commPayload.writeUInt16BE(1, 0); // mono
      commPayload.writeUInt32BE(commFrames, 2);
      commPayload.writeUInt16BE(8, 6); // 8-bit
      // 8000 Hz as 80-bit extended: 40 0b fa 00 ...
      Buffer.from([0x40, 0x0b, 0xfa, 0, 0, 0, 0, 0, 0, 0]).copy(commPayload, 8);
      if (compression) commPayload.write(compression, 18);
      const chunk = (type, payload) => {
        const b = Buffer.alloc(8 + payload.length);
        b.write(type, 0); b.writeUInt32BE(payload.length, 4); payload.copy(b, 8); return b;
      };
      const chunks = [chunk("COMM", commPayload)];
      if (ssndBytes != null) {
        chunks.push(chunk("SSND", Buffer.concat([u32(0, 0), Buffer.alloc(ssndBytes, 5)])));
      } else {
        chunks.push(Buffer.alloc(1_500_000, 5));
      }
      const body = Buffer.concat([Buffer.from(form), ...chunks]);
      const head = Buffer.alloc(8); head.write("FORM", 0); head.writeUInt32BE(body.length, 4);
      return Buffer.concat([head, body]);
    };
    // COMM claims 10 s (80k frames at 8 kHz); SSND carries 232 s.
    const lying = aiff({ commFrames: 80_000, ssndBytes: 232 * 8000 });
    const a = sliceAnonymousPreview(lying, { duration: 10, mediaType: "audio", mimeType: "audio/aiff" });
    assert.ok(a.buffer.length <= lying.length / 5, `SSND byte cut, got ${a.buffer.length}`);
    const sec = await resolveAudioDurationSec({ declared: 10, buffer: lying, mimeType: "audio/aiff" });
    assert.ok(sec > 200, `SSND probed duration, got ${sec}`);
    // No SSND at all: COMM is an unproven claim; fallback binds even
    // with a short stored duration and a file under the ceiling.
    const noSsnd = aiff({ commFrames: 80_000 });
    const b = sliceAnonymousPreview(noSsnd, { duration: 10, mediaType: "audio", mimeType: "audio/aiff" });
    assert.ok(b.buffer.length <= (30 * 128_000) / 8, `no-SSND fallback, got ${b.buffer.length}`);
    // AIFC compressed audio: COMM/SSND byte math does not apply.
    const compressed = aiff({ commFrames: 80_000, ssndBytes: 1_500_000, form: "AIFC", compression: "ima4" });
    const c = sliceAnonymousPreview(compressed, { duration: 10, mediaType: "audio", mimeType: "audio/aiff" });
    assert.ok(c.buffer.length <= (30 * 128_000) / 8, `AIFC fallback, got ${c.buffer.length}`);
  });

  it("FLAC frame evidence distrusts the STREAMINFO total, including total=0", async () => {
    const crc8 = (bytes) => {
      let crc = 0;
      for (const byte of bytes) {
        crc ^= byte;
        for (let k = 0; k < 8; k++) crc = (crc & 0x80) ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
      }
      return crc;
    };
    const codedNumber = (value) => {
      if (value < 0x80) return Buffer.from([value]);
      if (value < 0x800) return Buffer.from([0xc0 | (value >> 6), 0x80 | (value & 0x3f)]);
      if (value < 0x10000) {
        return Buffer.from([0xe0 | (value >> 12), 0x80 | ((value >> 6) & 0x3f), 0x80 | (value & 0x3f)]);
      }
      return Buffer.from([0xf0 | (value >> 18), 0x80 | ((value >> 12) & 0x3f),
        0x80 | ((value >> 6) & 0x3f), 0x80 | (value & 0x3f)]);
    };
    // Fixed-blocksize frames: 4096 samples each, coded frame number
    // increments by one, header CRC-8 valid.
    const flacFrame = (frameNumber) => {
      const head = Buffer.concat([
        Buffer.from([0xff, 0xf8, 0xc0, 0x18]), // sync, blocksize code 12, stereo 16-bit
        codedNumber(frameNumber),
      ]);
      return Buffer.concat([head, Buffer.from([crc8(head)]), Buffer.alloc(1000, 0)]);
    };
    const flac = ({ total, frames }) => {
      const streaminfo = Buffer.alloc(34);
      const rate = 44100;
      streaminfo[10] = rate >> 12; streaminfo[11] = (rate >> 4) & 0xff;
      streaminfo[12] = ((rate & 0xf) << 4) | 0x2;
      streaminfo[13] = 0xf0 | Math.floor(total / 2 ** 32);
      streaminfo.writeUInt32BE(total % 2 ** 32, 14);
      const head = Buffer.concat([Buffer.from("fLaC"), Buffer.from([0x80, 0, 0, 34]), streaminfo]);
      const body = frames > 0
        ? Buffer.concat(Array.from({ length: frames }, (_, k) => flacFrame(k)))
        : Buffer.alloc(1_500_000, 9);
      return Buffer.concat([head, body]);
    };
    // 2500 frames x 4096 samples / 44.1 kHz = 232 s of frames.
    for (const total of [44100 * 10, 0]) {
      const full = flac({ total, frames: 2500 });
      const anon = sliceAnonymousPreview(full, { duration: 10, mediaType: "audio", mimeType: "audio/flac" });
      assert.ok(anon.buffer.length <= full.length / 5,
        `flac frame cut (total=${total}), got ${anon.buffer.length}`);
      const sec = await resolveAudioDurationSec({ declared: 10, buffer: full, mimeType: "audio/flac" });
      assert.ok(sec > 200, `flac frame duration (total=${total}), got ${sec}`);
    }
    // total=0 and no readable frames: the declared value must not
    // become the stored duration that then corroborates itself.
    const unproven = flac({ total: 0, frames: 0 });
    assert.equal(await resolveAudioDurationSec({ declared: 10, buffer: unproven, mimeType: "audio/flac" }), 0);
    const anon = sliceAnonymousPreview(unproven, { duration: 10, mediaType: "audio", mimeType: "audio/flac" });
    assert.ok(anon.buffer.length <= (30 * 128_000) / 8,
      `flac unproven fallback, got ${anon.buffer.length}`);
    // A short STREAMINFO total with no frames behind it is a claim,
    // not corroboration: fallback binds despite the stored 10 s.
    const claimOnly = flac({ total: 44100 * 10, frames: 0 });
    const anon2 = sliceAnonymousPreview(claimOnly, { duration: 10, mediaType: "audio", mimeType: "audio/flac" });
    assert.ok(anon2.buffer.length <= (30 * 128_000) / 8,
      `flac claim-only fallback, got ${anon2.buffer.length}`);
  });

  it("Ogg duration is the max granule per serial over validated pages", () => {
    const crcTable = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let r = n << 24;
        for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
        table[n] = r >>> 0;
      }
      return table;
    })();
    const oggCrc = (buf) => {
      let crc = 0;
      for (const byte of buf) crc = ((crc << 8) ^ crcTable[((crc >> 24) ^ byte) & 0xff]) >>> 0;
      return crc;
    };
    const page = ({ serial, seq, granule, payload, type = 0, badCrc = false }) => {
      const segments = [];
      let left = payload.length;
      while (left >= 255) { segments.push(255); left -= 255; }
      segments.push(left);
      const head = Buffer.alloc(27 + segments.length);
      head.write("OggS", 0); head[5] = type;
      head.writeBigUInt64LE(BigInt(granule), 6);
      head.writeUInt32LE(serial, 14);
      head.writeUInt32LE(seq, 18);
      head[26] = segments.length;
      segments.forEach((s, k) => { head[27 + k] = s; });
      const full = Buffer.concat([head, payload]);
      full.writeUInt32LE(badCrc ? 0xdeadbeef : oggCrc(full), 22);
      return full;
    };
    const vorbisId = (() => {
      const p = Buffer.alloc(30); p[0] = 1; p.write("vorbis", 1);
      p[11] = 2; p.writeUInt32LE(44100, 12); return p;
    })();
    const filler = Buffer.alloc(60_000, 7);
    // Chained streams: serial 1 runs 232 s, serial 2 (appended) runs
    // 10 s. The last page alone says 10 s; the file holds 242 s.
    const chained = Buffer.concat([
      page({ serial: 1, seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ serial: 1, seq: 1, granule: 232 * 44100, payload: filler, type: 4 }),
      page({ serial: 2, seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ serial: 2, seq: 1, granule: 10 * 44100, payload: filler, type: 4 }),
    ]);
    const a = sliceAnonymousPreview(chained, { duration: 10, mediaType: "audio", mimeType: "audio/ogg" });
    assert.ok(a.buffer.length <= chained.length / 5, `chained ogg cut, got ${a.buffer.length}`);
    // A trailing fake page (bad CRC, short granule) must not become
    // the duration reading; the validated long granule stands.
    const faked = Buffer.concat([
      page({ serial: 1, seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ serial: 1, seq: 1, granule: 232 * 44100, payload: filler, type: 4 }),
      page({ serial: 1, seq: 2, granule: 10 * 44100, payload: filler, badCrc: true }),
      Buffer.alloc(1_200_000, 7),
    ]);
    const b = sliceAnonymousPreview(faked, { duration: 10, mediaType: "audio", mimeType: "audio/ogg" });
    assert.ok(b.buffer.length <= faked.length / 5, `fake ogg page ignored, got ${b.buffer.length}`);
    // No identification header for the serial: granule rate unknown,
    // duration unproven, fallback binds despite the stored 10 s.
    const unknown = Buffer.concat(Array.from({ length: 25 }, (_, k) =>
      page({ serial: 9, seq: k, granule: Math.floor((10 * 44100 * (k + 1)) / 25),
        payload: Buffer.alloc(60_000, 7), type: k === 0 ? 2 : k === 24 ? 4 : 0 })));
    const c = sliceAnonymousPreview(unknown, { duration: 10, mediaType: "audio", mimeType: "audio/ogg" });
    assert.ok(c.buffer.length <= (30 * 128_000) / 8, `unknown ogg fallback, got ${c.buffer.length}`);
  });

  it("anonymous no-duration fallback binds regardless of declared bitrate, never len-1", () => {
    const big = Buffer.alloc(5_000_000, 7);
    const a = sliceAnonymousPreview(big, { mediaType: "audio", bitrate: 100_000_000 });
    assert.ok(a.buffer.length <= (30 * 128_000) / 8, `fallback binds, got ${a.buffer.length}`);
    const small = Buffer.alloc(300_000, 7);
    const b = sliceAnonymousPreview(small, { mediaType: "audio", bitrate: 100_000_000 });
    // Under the fallback bound the answer is the bound itself (the
    // whole file fits it), never a len-1 token pretending to bind.
    assert.ok(b.buffer.length <= (30 * 128_000) / 8, `fallback bound, got ${b.buffer.length}`);
    assert.notEqual(b.buffer.length, small.length - 1, "not a len-1 token");
    const video = Buffer.alloc(5_000_000, 7);
    const c = sliceAnonymousPreview(video, { mediaType: "video", mimeType: "video/mp4", bitrate: 100_000_000 });
    assert.ok(c.buffer.length <= (30 * 1_000_000) / 8, `video fallback binds, got ${c.buffer.length}`);
  });

  it("WebM first Info wins, scale is sanity-checked, blocks floor without DefaultDuration", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = (scale, durationTicks) => el("1549a966", Buffer.concat([
      uintEl("2ad7b1", scale, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(durationTicks); return b; })()),
    ]));
    const track = (number, type, codec) => el("ae", Buffer.concat([
      uintEl("d7", number), uintEl("83", type), el("86", Buffer.from(codec)),
    ]));
    const tracks = (...ts) => el("1654ae6b", Buffer.concat(ts));
    const block = (trackNumber, rel, frames = 1, payloadBytes = 8) => {
      const lacing = frames > 1 ? 0x02 : 0; // Xiph lacing flag bits
      const head = [0x80 | trackNumber, (rel >> 8) & 0xff, rel & 0xff, 0x80 | lacing];
      if (frames > 1) head.push(frames - 1, ...Array.from({ length: frames - 1 }, () => 1));
      return el("a3", Buffer.concat([Buffer.from(head), Buffer.alloc(payloadBytes, 1)]));
    };
    const cluster = (ts, blocks) => el("1f43b675", Buffer.concat([
      uintEl("e7", ts, 4), ...blocks,
    ]));
    const webm = (parts, fillerBytes = 0) => Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      Buffer.from("18538067", "hex"), Buffer.from([0xff]), // Segment, unknown size
      ...parts,
      ...(fillerBytes ? [Buffer.concat([Buffer.from([0xec]), vint(fillerBytes), Buffer.alloc(fillerBytes, 4)])] : []),
    ]);
    const audioTracks = tracks(track(1, 2, "A_OPUS"));
    // A second Info (scale 1, tiny duration) after the real one must
    // not rescale the first Info's 232 s reading down to nothing.
    const secondInfo = webm([
      info(1_000_000, 232_000), audioTracks, cluster(0, [block(1, 0)]),
      info(1, 10),
    ], 4_000_000);
    const a = sliceAnonymousPreview(secondInfo, { duration: 10, mediaType: "video", mimeType: "video/webm" });
    assert.ok(a.buffer.length <= secondInfo.length / 5, `first Info wins, got ${a.buffer.length}`);
    // Insane scale (1 ns/tick over millisecond ticks): sanity falls
    // back to the default scale instead of believing 0.232 s.
    const insaneScale = webm([
      info(1, 232_000), audioTracks, cluster(232_000, [block(1, 0)]),
    ], 4_000_000);
    const b = sliceAnonymousPreview(insaneScale, { duration: 10, mediaType: "video", mimeType: "video/webm" });
    assert.ok(b.buffer.length <= insaneScale.length / 5, `scale sanity, got ${b.buffer.length}`);
    // 100k audio blocks, all stamped 0, no DefaultDuration, Info and
    // stored both claim 10 s: block count x minimum frame duration
    // floors the real length (~250 s at 2.5 ms/block).
    const manyBlocks = webm([
      info(1_000_000, 10_000), audioTracks,
      cluster(0, Array.from({ length: 100_000 }, () => block(1, 0))),
    ], 2_000_000);
    const c = sliceAnonymousPreview(manyBlocks, { duration: 10, mediaType: "audio", mimeType: "audio/webm" });
    assert.ok(c.buffer.length <= manyBlocks.length / 5, `block-count floor, got ${c.buffer.length}`);
    // Laced blocks carry many frames: 10k blocks x 10 frames floors
    // the same way.
    const laced = webm([
      info(1_000_000, 10_000), audioTracks,
      cluster(0, Array.from({ length: 10_000 }, () => block(1, 0, 10, 64))),
    ], 3_000_000);
    const d = sliceAnonymousPreview(laced, { duration: 10, mediaType: "audio", mimeType: "audio/webm" });
    assert.ok(d.buffer.length <= laced.length / 5, `laced frame floor, got ${d.buffer.length}`);
    // A video track with no blocks proves nothing: audio blocks +
    // a declared video label still get the audio ceiling.
    const fakeVideo = webm([
      info(1_000_000, 10_000),
      tracks(track(1, 2, "A_OPUS"), track(2, 1, "V_VP9")),
      cluster(0, [block(1, 0)]),
    ], 10_000_000);
    const e = sliceAnonymousPreview(fakeVideo, { duration: 10, mediaType: "video", mimeType: "video/webm" });
    assert.ok(e.buffer.length <= (30 * 512_000) / 8, `blockless video track, got ${e.buffer.length}`);
  });

  it("unknown codec or no AV evidence distrusts whatever the hdlr claims (pass 5)", () => {
    // An unknown codec under a meta/text handler is still unknown
    // content: fallback binds, the short stored claim serves nothing
    // whole, and the declared video label gets no video ceiling.
    for (const hdlrKind of ["meta", "text"]) {
      const full = mp4Track({
        entries: [{ codec: "xxxx" }], hdlrKind,
        sttsEntries: [[10, 44100]], sampleCount: 10, filler: 1_500_000,
      });
      const a = anonAudio(full, { mediaType: "video", mimeType: "video/mp4" });
      assert.ok(a.length <= (30 * 128_000) / 8,
        `unknown codec under ${hdlrKind} hdlr, got ${a.length}`);
    }
    // No audio/video evidence at all (subtitle/metadata entries only,
    // or no stsd entries): the file's content is unproven, so the
    // strictest ceiling and the fallback govern a short claim.
    for (const [entries, hdlrKind] of [
      [[{ codec: "tx3g" }], "text"],
      [[{ codec: "meta" }], "meta"],
      [[], "meta"],
    ]) {
      const full = mp4Track({
        entries, hdlrKind,
        sttsEntries: [[10, 44100]], sampleCount: 10, filler: 1_500_000,
      });
      const a = anonAudio(full, { mediaType: "video", mimeType: "video/mp4" });
      assert.ok(a.length <= (30 * 128_000) / 8,
        `no AV evidence (${entries[0]?.codec || "no entries"}), got ${a.length}`);
    }
  });

  it("samples mapped past the stsd cap are unknown and distrusted (pass 5)", () => {
    // 64 avc1 entries fill the inspected cap; every chunk maps to
    // description 65 (mp4a). Uninspected mapped samples are charged
    // as unknown audio, never as the inspected video entries.
    const pastCap = mp4Track({
      entries: [...Array.from({ length: 64 }, () => ({ codec: "avc1" })),
        { codec: "mp4a" }],
      stsc: [[1, 1000, 65]], chunks: 10,
      sttsEntries: [[10000, 1]], sampleCount: 10000, hdlrKind: "vide",
    });
    const a = anonAudio(pastCap, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(a.length <= pastCap.length / 5, `past-cap floor, got ${a.length}`);
    assert.ok(a.length <= (30 * 512_000) / 8, `past-cap audio ceiling, got ${a.length}`);
    // Even few past-cap samples with a short stored claim: the codec
    // is uninspected, so fallback binds instead of serving whole.
    const fewPastCap = mp4Track({
      entries: Array.from({ length: 65 }, () => ({ codec: "avc1" })),
      stsc: [[1, 43, 65]], chunks: 10, filler: 1_500_000, hdlrKind: "vide",
    });
    const b = anonAudio(fewPastCap, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(b.length <= (30 * 128_000) / 8, `few past-cap fallback, got ${b.length}`);
  });

  it("duplicate moov: first wins and the duplicate distrusts (pass 5)", () => {
    const moovOf = (full) => {
      const ftypLen = full.readUInt32BE(0);
      const moovLen = full.readUInt32BE(ftypLen);
      return { ftyp: full.subarray(0, ftypLen), moov: full.subarray(ftypLen, ftypLen + moovLen) };
    };
    const long = moovOf(mp4Track({
      entries: [{ codec: "mp4a" }], sttsEntries: [[10000, 1]],
      sampleCount: 10000, filler: 0,
    }));
    const short = moovOf(mp4Track({
      entries: [{ codec: "avc1" }], hdlrKind: "vide", filler: 0,
    }));
    // Real (long, audio) moov first, decoy (short, video) second:
    // the decoy must not become the reading.
    const decoySecond = Buffer.concat(
      [long.ftyp, long.moov, short.moov, box("mdat", Buffer.alloc(4_000_000, 3))]);
    const a = anonAudio(decoySecond, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(a.length <= decoySecond.length / 5, `first moov wins, got ${a.length}`);
    assert.ok(a.length <= (30 * 512_000) / 8, `first moov audio ceiling, got ${a.length}`);
    // Short moov first, long second: first still wins, but a file
    // with two moovs is unproven — fallback binds the short claim.
    const decoyFirst = Buffer.concat(
      [short.ftyp, short.moov, long.moov, box("mdat", Buffer.alloc(20_000_000, 3))]);
    const b = anonAudio(decoyFirst, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(b.length <= (10 * 1_000_000) / 8, `duplicate moov distrusts, got ${b.length}`);
  });

  it("duplicate stsc firstChunk is ambiguous and charged strictest (pass 5)", () => {
    // Two entries claim chunk 1: 1000 samples/chunk of description 2
    // (mp4a) and 43/chunk of description 1 (avc1). Whichever a player
    // honours, the strictest reading (mp4a floor + audio ceiling +
    // distrust) governs — the last entry must not silently win.
    const dup = mp4Track({
      entries: [{ codec: "avc1" }, { codec: "mp4a" }],
      stsc: [[1, 1000, 2], [1, 43, 1]], chunks: 10, hdlrKind: "vide",
    });
    const a = anonAudio(dup, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(a.length <= dup.length / 5, `duplicate stsc strictest floor, got ${a.length}`);
    assert.ok(a.length <= (30 * 512_000) / 8, `duplicate stsc audio ceiling, got ${a.length}`);
    // Same description, conflicting samples-per-chunk: the larger
    // sample total floors the duration.
    const dupCount = mp4Track({
      entries: [{ codec: "avc1" }],
      stsc: [[1, 1000, 1], [1, 43, 1]], chunks: 10, hdlrKind: "vide",
    });
    const b = anonAudio(dupCount, { mediaType: "video", mimeType: "video/mp4" });
    assert.ok(b.length <= (dupCount.length * 3) / 4,
      `duplicate stsc max samples, got ${b.length}`);
    // Identical duplicate entries are not ambiguous: a corroborated
    // short video still serves whole under the video ceiling.
    const identical = mp4Track({
      entries: [{ codec: "avc1" }],
      stsc: [[1, 43, 1], [1, 43, 1]], chunks: 10, filler: 1_500_000, hdlrKind: "vide",
    });
    const c = anonAudio(identical, { mediaType: "video", mimeType: "video/mp4" });
    assert.equal(c.length, identical.length, "identical stsc duplicate stays corroborated");
  });

  it("Ogg sequence gaps/restarts distrust and ID headers count only as first packet (pass 5)", () => {
    const crcTable = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let r = n << 24;
        for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
        table[n] = r >>> 0;
      }
      return table;
    })();
    const oggCrc = (buf) => {
      let crc = 0;
      for (const byte of buf) crc = ((crc << 8) ^ crcTable[((crc >> 24) ^ byte) & 0xff]) >>> 0;
      return crc;
    };
    const page = ({ serial = 1, seq, granule, payload, type = 0 }) => {
      const segments = [];
      let left = payload.length;
      while (left >= 255) { segments.push(255); left -= 255; }
      segments.push(left);
      const head = Buffer.alloc(27 + segments.length);
      head.write("OggS", 0); head[5] = type;
      head.writeBigUInt64LE(BigInt(granule), 6);
      head.writeUInt32LE(serial, 14);
      head.writeUInt32LE(seq, 18);
      head[26] = segments.length;
      segments.forEach((s, k) => { head[27 + k] = s; });
      const full = Buffer.concat([head, payload]);
      full.writeUInt32LE(oggCrc(full), 22);
      return full;
    };
    const vorbisId = (() => {
      const p = Buffer.alloc(30); p[0] = 1; p.write("vorbis", 1);
      p[11] = 2; p.writeUInt32LE(44100, 12); return p;
    })();
    const opusId = (() => {
      const p = Buffer.alloc(19); p.write("OpusHead", 0); p[8] = 1; p[9] = 2; return p;
    })();
    const filler = Buffer.alloc(60_000, 7);
    const tail = Buffer.alloc(1_200_000, 7);
    const anonOgg = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/ogg",
    }).buffer;
    // Sequence gap: seq 2 is missing and seq 3 carries a 232 s
    // granule. The gap page's content is unaccounted — distrust
    // (and/or its granule) must bind, not the 10 s prefix.
    const gap = Buffer.concat([
      page({ seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ seq: 1, granule: 10 * 44100, payload: filler }),
      page({ seq: 3, granule: 232 * 44100, payload: filler }),
      tail,
    ]);
    assert.ok(anonOgg(gap).length <= (30 * 128_000) / 8,
      `ogg sequence gap, got ${anonOgg(gap).length}`);
    // Restart without BOS/EOS: sequence resets to 0 mid-stream.
    const restart = Buffer.concat([
      page({ seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ seq: 1, granule: 10 * 44100, payload: filler }),
      page({ seq: 0, granule: 232 * 44100, payload: filler }),
      page({ seq: 1, granule: 232 * 44100, payload: filler }),
      tail,
    ]);
    assert.ok(anonOgg(restart).length <= (30 * 128_000) / 8,
      `ogg sequence restart, got ${anonOgg(restart).length}`);
    // Identification header that is not the first packet proves no
    // granule rate: the serial stays unknown and fallback binds.
    for (const id of [vorbisId, opusId]) {
      const lateId = Buffer.concat([
        page({ seq: 0, granule: 0, payload: filler, type: 2 }),
        page({ seq: 1, granule: 10 * 44100, payload: Buffer.concat([id, filler]) }),
        page({ seq: 2, granule: 10 * 44100, payload: filler }),
        tail,
      ]);
      assert.ok(anonOgg(lateId).length <= (30 * 128_000) / 8,
        `late ogg ID header, got ${anonOgg(lateId).length}`);
    }
    // Guard: real first-packet ID + comment + setup headers with
    // contiguous sequence and a short granule still corroborate a
    // short file whole. The data packet is a long-block mode packet.
    const legitData = Buffer.from(filler); legitData[0] = 2;
    const legit = Buffer.concat([
      page({ seq: 0, granule: 0, payload: vorbisIdPacket(), type: 2 }),
      page({ seq: 1, granule: 0, payload: vorbisCommentPacket() }),
      page({ seq: 2, granule: 0, payload: vorbisSetupPacket() }),
      page({ seq: 3, granule: 10 * 44100, payload: legitData, type: 4 }),
    ]);
    assert.equal(anonOgg(legit).length, legit.length, "legit ogg short file whole");
  });

  it("WebM Info counts only at segment level and TimestampScale=0 distrusts (pass 5)", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = (scale, durationTicks) => el("1549a966", Buffer.concat([
      uintEl("2ad7b1", scale, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(durationTicks); return b; })()),
    ]));
    const track = (number, type, codec) => el("ae", Buffer.concat([
      uintEl("d7", number), uintEl("83", type), el("86", Buffer.from(codec)),
    ]));
    const audioTracks = el("1654ae6b", track(1, 2, "A_OPUS"));
    const block = (trackNumber, rel) => el("a3", Buffer.concat([
      Buffer.from([0x80 | trackNumber, (rel >> 8) & 0xff, rel & 0xff, 0x80]),
      Buffer.alloc(8, 1),
    ]));
    const cluster = (ts, blocks) => el("1f43b675", Buffer.concat([
      uintEl("e7", ts, 4), ...blocks,
    ]));
    const webm = (parts, fillerBytes = 0) => Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      Buffer.from("18538067", "hex"), Buffer.from([0xff]),
      ...parts,
      ...(fillerBytes ? [Buffer.concat([Buffer.from([0xec]), vint(fillerBytes), Buffer.alloc(fillerBytes, 4)])] : []),
    ]);
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    // A decoy Info nested in Tags (claiming 10 s) before the real
    // segment-level Info (232 s) must not consume the first-Info slot.
    const nestedDecoy = webm([
      el("1254c367", info(1_000_000, 10_000)),
      info(1_000_000, 232_000), audioTracks, cluster(0, [block(1, 0)]),
    ], 4_000_000);
    assert.ok(anonWebm(nestedDecoy).length <= nestedDecoy.length / 5,
      `nested Info ignored, got ${anonWebm(nestedDecoy).length}`);
    // Only a nested Info: no segment-level duration evidence, so a
    // short stored claim is unproven and fallback binds.
    const nestedOnly = webm([
      el("1254c367", info(1_000_000, 10_000)),
      audioTracks, cluster(0, [block(1, 0)]),
    ], 1_500_000);
    assert.ok(anonWebm(nestedOnly).length <= (30 * 128_000) / 8,
      `nested-only Info distrusts, got ${anonWebm(nestedOnly).length}`);
    // TimestampScale=0 is not the default scale: it distrusts the
    // short claim instead of silently reading ticks at 1 ms.
    const zeroScale = webm([
      info(0, 10_000), audioTracks, cluster(0, [block(1, 0)]),
    ], 1_500_000);
    assert.ok(anonWebm(zeroScale).length <= (30 * 128_000) / 8,
      `zero TimestampScale distrusts, got ${anonWebm(zeroScale).length}`);
  });

  it("duplicate singleton MP4 boxes distrust, first stands (pass 6)", () => {
    // One short audio track; stsz+stz2 and stco+co64 pairs both
    // present and consistent. `dup` names the singleton box type
    // inserted a second time inside its proper parent.
    const build = (dup = null, decoy = null) => {
      const mvhdBox = (dur = 10000) => box("mvhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(dur, 16); return p;
      })());
      const tkhd = box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p;
      })());
      const mdhdBox = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(44100, 12); p.writeUInt32BE(441000, 16); return p;
      })());
      const hdlrBox = (kind = "soun") => box("hdlr", (() => {
        const p = Buffer.alloc(12); p.write(kind, 8); return p;
      })());
      const entry = (codec) => box(codec, (() => {
        const p = Buffer.alloc(28); p.writeUInt16BE(2, 16); p.writeUInt32BE(44100 * 65536, 24); return p;
      })());
      const stsdBox = (codec = "mp4a") => box("stsd", Buffer.concat([u32(0, 1), entry(codec)]));
      const sttsBox = box("stts", Buffer.concat([u32(0, 1), u32(430, 1024)]));
      const stszBox = box("stsz", u32(0, 0, 430));
      const stz2Box = box("stz2", (() => {
        const p = Buffer.alloc(12); p[7] = 4; p.writeUInt32BE(430, 8); return p;
      })());
      const stscBox = box("stsc", Buffer.concat([u32(0, 1), u32(1, 43, 1)]));
      const stcoBox = box("stco", Buffer.concat([u32(0, 10),
        ...Array.from({ length: 10 }, (_, k) => u32(1000 + k))]));
      const co64Box = box("co64", Buffer.concat([u32(0, 10),
        ...Array.from({ length: 10 }, (_, k) => {
          const p = Buffer.alloc(8); p.writeBigUInt64BE(BigInt(1000 + k)); return p;
        })]));
      const stblParts = [stsdBox(), sttsBox, stszBox, stz2Box, stscBox, stcoBox, co64Box];
      const stblDup = {
        stsd: () => stsdBox(decoy === "stsd" ? "avc1" : "mp4a"),
        stts: () => sttsBox, stsz: () => stszBox, stz2: () => stz2Box,
        stsc: () => stscBox, stco: () => stcoBox, co64: () => co64Box,
      };
      if (stblDup[dup]) stblParts.push(stblDup[dup]());
      const stblBox = () => box("stbl", Buffer.concat(stblParts));
      const minfParts = [stblBox()];
      if (dup === "stbl") minfParts.push(stblBox());
      const minfBox = () => box("minf", Buffer.concat(minfParts));
      const mdiaParts = [mdhdBox, hdlrBox(), minfBox()];
      if (dup === "mdhd") mdiaParts.push(mdhdBox);
      if (dup === "hdlr") mdiaParts.push(hdlrBox(decoy === "hdlr" ? "vide" : "soun"));
      if (dup === "minf") mdiaParts.push(minfBox());
      const mdiaBox = () => box("mdia", Buffer.concat(mdiaParts));
      const trakParts = [tkhd, mdiaBox()];
      if (dup === "mdia") trakParts.push(mdiaBox());
      const moovParts = [mvhdBox(), box("trak", Buffer.concat(trakParts))];
      if (dup === "mvhd") moovParts.push(mvhdBox(decoy === "mvhd" ? 232000 : 10000));
      return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")),
        box("moov", Buffer.concat(moovParts)), box("mdat", Buffer.alloc(1_500_000, 3))]);
    };
    // Guard: the singleton-free file (stsz+stz2, stco+co64 pairs
    // included) is corroborated short and serves whole.
    const legit = build();
    assert.equal(anonAudio(legit).length, legit.length, "legit singletons whole");
    // Every duplicate singleton, even an identical copy, distrusts:
    // fallback scaled to the 10 s claim binds instead of whole.
    for (const dup of ["mvhd", "mdia", "mdhd", "hdlr", "minf", "stbl",
      "stsd", "stts", "stsz", "stz2", "stsc", "stco", "co64"]) {
      const full = build(dup);
      assert.ok(anonAudio(full).length <= (10 * 128_000) / 8,
        `duplicate ${dup} distrusts, got ${anonAudio(full).length}`);
    }
    // First stands: a decoy second mvhd claiming 232 s, a decoy
    // second hdlr claiming video, and a decoy second stsd claiming
    // avc1 never become the reading/kind — the first (10 s audio)
    // reading plus distrust gives the audio fallback bound.
    for (const dup of ["mvhd", "hdlr", "stsd"]) {
      const full = build(dup, dup);
      const a = anonAudio(full, { mediaType: "video", mimeType: "video/mp4" });
      assert.ok(a.length <= (10 * 128_000) / 8,
        `first ${dup} stands, got ${a.length}`);
    }
  });

  it("Ogg payload after the last granule distrusts; headers do not (pass 6)", () => {
    const crcTable = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let r = n << 24;
        for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
        table[n] = r >>> 0;
      }
      return table;
    })();
    const oggCrc = (buf) => {
      let crc = 0;
      for (const byte of buf) crc = ((crc << 8) ^ crcTable[((crc >> 24) ^ byte) & 0xff]) >>> 0;
      return crc;
    };
    const page = ({ serial = 1, seq, granule, payload, type = 0 }) => {
      const segments = [];
      let left = payload.length;
      while (left >= 255) { segments.push(255); left -= 255; }
      segments.push(left);
      const head = Buffer.alloc(27 + segments.length);
      head.write("OggS", 0); head[5] = type;
      head.writeBigUInt64LE(BigInt(granule), 6);
      head.writeUInt32LE(serial, 14);
      head.writeUInt32LE(seq, 18);
      head[26] = segments.length;
      segments.forEach((s, k) => { head[27 + k] = s; });
      const full = Buffer.concat([head, payload]);
      full.writeUInt32LE(oggCrc(full), 22);
      return full;
    };
    const vorbisPacket = (kind, extra = 23) => {
      const p = Buffer.alloc(7 + extra, 7); p[0] = kind; p.write("vorbis", 1); return p;
    };
    const vorbisId = (() => {
      const p = vorbisPacket(1); p[11] = 2; p.writeUInt32LE(44100, 12); return p;
    })();
    const opusHead = (() => {
      const p = Buffer.alloc(19, 7); p.write("OpusHead", 0); p[8] = 1; p[9] = 2; return p;
    })();
    const opusTags = (() => {
      const p = Buffer.alloc(30, 7); p.write("OpusTags", 0); return p;
    })();
    const filler = Buffer.alloc(60_000, 7);
    const tail = Buffer.alloc(1_200_000, 7);
    const anonOgg = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/ogg",
    }).buffer;
    const fallback = (10 * 128_000) / 8;
    // Payload after the last granule: a corroborated 10 s page, then
    // data pages carrying no granule position (-1, then 0), no EOS.
    // The trailing payload is unaccounted — fallback binds.
    for (const trailingGranule of ["18446744073709551615", 0]) {
      const trailing = Buffer.concat([
        page({ seq: 0, granule: 0, payload: vorbisId, type: 2 }),
        page({ seq: 1, granule: 10 * 44100, payload: filler }),
        page({ seq: 2, granule: trailingGranule, payload: filler }),
        page({ seq: 3, granule: trailingGranule, payload: filler }),
        tail,
      ]);
      assert.ok(anonOgg(trailing).length <= fallback,
        `payload after last granule (${trailingGranule}), got ${anonOgg(trailing).length}`);
    }
    // Same with EOS on the trailing page, and with the granule
    // merely repeating the last position over new data payload.
    const trailingEos = Buffer.concat([
      page({ seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ seq: 1, granule: 10 * 44100, payload: filler }),
      page({ seq: 2, granule: "18446744073709551615", payload: filler, type: 4 }),
      tail,
    ]);
    assert.ok(anonOgg(trailingEos).length <= fallback,
      `trailing payload with EOS, got ${anonOgg(trailingEos).length}`);
    const repeated = Buffer.concat([
      page({ seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ seq: 1, granule: 10 * 44100, payload: filler }),
      page({ seq: 2, granule: 10 * 44100, payload: filler, type: 4 }),
      tail,
    ]);
    assert.ok(anonOgg(repeated).length <= fallback,
      `repeated granule over new payload, got ${anonOgg(repeated).length}`);
    // A second serial that is data-bearing with maxGranule 0, known
    // rate, no EOS, beside a proven 10 s serial: unaccounted content
    // distrusts regardless of EOS/rate.
    const zeroGranuleSerial = Buffer.concat([
      page({ serial: 1, seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ serial: 1, seq: 1, granule: 10 * 44100, payload: filler, type: 4 }),
      page({ serial: 2, seq: 0, granule: 0, payload: vorbisId, type: 2 }),
      page({ serial: 2, seq: 1, granule: 0, payload: vorbisPacket(3) }),
      page({ serial: 2, seq: 2, granule: 0, payload: vorbisPacket(5) }),
      page({ serial: 2, seq: 3, granule: 0, payload: filler }),
      tail,
    ]);
    assert.ok(anonOgg(zeroGranuleSerial).length <= fallback,
      `maxGranule 0 data-bearing serial, got ${anonOgg(zeroGranuleSerial).length}`);
    // Guards: legit header packets at granule 0 (Vorbis ID/comment/
    // setup, OpusHead/OpusTags) before a short data page serve
    // whole, including a setup packet continued across pages and a
    // data packet continued across a granule -1 page.
    const vorbisData = Buffer.from(filler); vorbisData[0] = 2; // long-block mode
    const legitVorbis = Buffer.concat([
      page({ seq: 0, granule: 0, payload: vorbisIdPacket(), type: 2 }),
      page({ seq: 1, granule: 0, payload: vorbisCommentPacket() }),
      page({ seq: 2, granule: 0, payload: vorbisSetupPacket({ codebooks: 64 }) }),
      page({ seq: 3, granule: 10 * 44100, payload: vorbisData, type: 4 }),
    ]);
    assert.equal(anonOgg(legitVorbis).length, legitVorbis.length,
      "legit vorbis headers whole");
    const opusData = Buffer.from(filler); opusData[0] = 0xf8; // 20 ms TOC
    const legitOpus = Buffer.concat([
      page({ seq: 0, granule: 0, payload: opusHeadPacket(), type: 2 }),
      page({ seq: 1, granule: 0, payload: opusTagsPacket() }),
      page({ seq: 2, granule: 10 * 48000, payload: opusData, type: 4 }),
    ]);
    assert.equal(anonOgg(legitOpus).length, legitOpus.length,
      "legit opus headers whole");
    // A packet continued across pages: segment table [255, 255]
    // with no terminating segment, continuation flag on the next.
    const pageSegments = ({ seq, granule, segments, payload, type = 0 }) => {
      const head = Buffer.alloc(27 + segments.length);
      head.write("OggS", 0); head[5] = type;
      head.writeBigUInt64LE(BigInt(granule), 6);
      head.writeUInt32LE(1, 14);
      head.writeUInt32LE(seq, 18);
      head[26] = segments.length;
      segments.forEach((s, k) => { head[27 + k] = s; });
      const full = Buffer.concat([head, payload]);
      full.writeUInt32LE(oggCrc(full), 22);
      return full;
    };
    const setup = vorbisSetupPacket({ codebooks: 64 });
    assert.ok(setup.length > 510, `continued setup shape, got ${setup.length}`);
    const continued = Buffer.concat([
      page({ seq: 0, granule: 0, payload: vorbisIdPacket(), type: 2 }),
      page({ seq: 1, granule: 0, payload: vorbisCommentPacket() }),
      pageSegments({
        seq: 2, granule: "18446744073709551615",
        segments: [255, 255], payload: setup.subarray(0, 510),
      }),
      page({ seq: 3, granule: 0, payload: setup.subarray(510), type: 1 }),
      // Data packet continued across a granule -1 page, then ends
      // at the 10 s granule: accounted, not trailing.
      pageSegments({
        seq: 4, granule: "18446744073709551615",
        segments: [255, 255], payload: vorbisData.subarray(0, 510),
      }),
      page({ seq: 5, granule: 10 * 44100, payload: vorbisData.subarray(510), type: 5 }),
    ]);
    assert.equal(anonOgg(continued).length, continued.length,
      "continued header/data packets whole");
  });

  it("more than one root WebM Segment distrusts, first stands (pass 6)", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = (durationTicks) => el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(durationTicks); return b; })()),
    ]));
    const audioTracks = el("1654ae6b", el("ae", Buffer.concat([
      uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_OPUS")),
    ])));
    const block = () => el("a3", Buffer.concat([
      Buffer.from([0x81, 0, 0, 0x80]), Buffer.alloc(8, 1),
    ]));
    const cluster = (ts) => el("1f43b675", Buffer.concat([uintEl("e7", ts, 4), block()]));
    const voidEl = (bytes) => Buffer.concat(
      [Buffer.from([0xec]), vint(bytes), Buffer.alloc(bytes, 4)]);
    const ebmlHead = el("1a45dfa3", uintEl("4286", 1));
    const knownSegment = (parts) => el("18538067", Buffer.concat(parts));
    const unknownSegment = (parts) => Buffer.concat([
      Buffer.from("18538067", "hex"), Buffer.from([0xff]), ...parts,
    ]);
    const shortParts = [info(10_000), audioTracks, cluster(0)];
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const fallback = (10 * 128_000) / 8;
    // Guards: a single root Segment (known or unknown size) with a
    // corroborated short claim serves whole, and a fake Segment
    // nested in Tags is not a root Segment.
    const legitKnown = Buffer.concat(
      [ebmlHead, knownSegment([...shortParts, voidEl(1_500_000)])]);
    assert.equal(anonWebm(legitKnown).length, legitKnown.length,
      "single known-size segment whole");
    const legitUnknown = Buffer.concat(
      [ebmlHead, unknownSegment([...shortParts, voidEl(1_500_000)])]);
    assert.equal(anonWebm(legitUnknown).length, legitUnknown.length,
      "single unknown-size segment whole");
    const nestedFake = Buffer.concat([ebmlHead, unknownSegment([
      el("1254c367", knownSegment([info(232_000)])),
      ...shortParts, voidEl(1_500_000),
    ])]);
    assert.equal(anonWebm(nestedFake).length, nestedFake.length,
      "nested fake segment is not a root segment");
    // A second root Segment (first known-size) distrusts even when
    // it merely repeats the short claim.
    const secondRoot = Buffer.concat([ebmlHead,
      knownSegment([...shortParts, voidEl(1_500_000)]),
      knownSegment(shortParts)]);
    assert.ok(anonWebm(secondRoot).length <= fallback,
      `second root segment distrusts, got ${anonWebm(secondRoot).length}`);
    // First stands: a decoy second root Segment claiming 232 s
    // never becomes the reading — first (10 s) plus distrust gives
    // the fallback bound, not a 30/232 fraction cut.
    const decoySecond = Buffer.concat([ebmlHead,
      knownSegment([...shortParts, voidEl(1_500_000)]),
      knownSegment([info(232_000), audioTracks, cluster(232_000)])]);
    assert.ok(anonWebm(decoySecond).length <= fallback,
      `first segment stands, got ${anonWebm(decoySecond).length}`);
    // Concatenated file: an appended Segment element inside an
    // unknown-size first Segment is a second root Segment; its
    // long cluster must not become the reading either.
    const appended = Buffer.concat([ebmlHead, unknownSegment([
      ...shortParts,
      knownSegment([info(232_000), audioTracks, cluster(232_000)]),
      voidEl(1_500_000),
    ])]);
    assert.ok(anonWebm(appended).length <= fallback,
      `appended segment distrusts, got ${anonWebm(appended).length}`);
  });

  it("Ogg empty/near-repeat granule cannot launder unaccounted data (pass 7)", () => {
    const crcTable = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let r = n << 24;
        for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
        table[n] = r >>> 0;
      }
      return table;
    })();
    const oggCrc = (buf) => {
      let crc = 0;
      for (const byte of buf) crc = ((crc << 8) ^ crcTable[((crc >> 24) ^ byte) & 0xff]) >>> 0;
      return crc;
    };
    // packets: array of Buffers, each terminated on this page.
    const page = ({ seq, granule, packets = [], type = 0 }) => {
      const segments = [];
      for (const packet of packets) {
        let left = packet.length;
        while (left >= 255) { segments.push(255); left -= 255; }
        segments.push(left);
      }
      // packets: [] is a truly empty page (segment count 0), not an
      // empty packet (which would be one zero-length segment).
      const head = Buffer.alloc(27 + segments.length);
      head.write("OggS", 0); head[5] = type;
      head.writeBigUInt64LE(BigInt(granule), 6);
      head.writeUInt32LE(1, 14);
      head.writeUInt32LE(seq, 18);
      head[26] = segments.length;
      segments.forEach((s, k) => { head[27 + k] = s; });
      const full = Buffer.concat([head, ...packets]);
      full.writeUInt32LE(oggCrc(full), 22);
      return full;
    };
    // Short-block Vorbis (blocksize0 64, mode 0): 32 samples/packet.
    // Opus TOC 0x80 is a 2.5 ms frame: 120 samples/packet.
    const filler = Buffer.alloc(60_000, 7); filler[0] = 0;
    const tail = Buffer.alloc(1_200_000, 7);
    const vorbisSmall = () => Buffer.alloc(10, 0);
    const opusSmall = () => { const p = Buffer.alloc(10, 7); p[0] = 0x80; return p; };
    const manyVorbisPackets = (n) => Array.from({ length: n }, vorbisSmall);
    const manyOpusPackets = (n) => Array.from({ length: n }, opusSmall);
    const anonOgg = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/ogg",
    }).buffer;
    const fallback = (10 * 128_000) / 8;
    const NO_GRANULE = "18446744073709551615";
    const vorbisHead = [
      page({ seq: 0, granule: 0, packets: [vorbisIdPacket({ block0: 6 })], type: 2 }),
      page({ seq: 1, granule: 0, packets: [vorbisCommentPacket()] }),
      page({ seq: 2, granule: 0, packets: [vorbisSetupPacket()] }),
    ];
    const opusHeadPages = [
      page({ seq: 0, granule: 0, packets: [opusHeadPacket()], type: 2 }),
      page({ seq: 1, granule: 0, packets: [opusTagsPacket()] }),
    ];
    // Guards: an empty EOS page repeating the granule with nothing
    // unaccounted, and data pages advancing exactly the minimum
    // packet duration per packet (Opus 120 samples, Vorbis 32),
    // serve whole.
    const legitEmptyEos = Buffer.concat([...vorbisHead,
      page({ seq: 3, granule: 10 * 44100, packets: [filler] }),
      page({ seq: 4, granule: 10 * 44100, packets: [], type: 4 }),
      tail]);
    assert.equal(anonOgg(legitEmptyEos).length, legitEmptyEos.length,
      "empty EOS repeat with nothing pending whole");
    const legitOpusMin = Buffer.concat([...opusHeadPages,
      page({ seq: 2, granule: 100 * 120, packets: manyOpusPackets(100) }),
      page({ seq: 3, granule: 200 * 120, packets: manyOpusPackets(100), type: 4 }),
      tail]);
    assert.equal(anonOgg(legitOpusMin).length, legitOpusMin.length,
      "opus minimum advance per packet whole");
    const legitVorbisMin = Buffer.concat([...vorbisHead,
      page({ seq: 3, granule: 100 * 32, packets: manyVorbisPackets(100) }),
      page({ seq: 4, granule: 200 * 32, packets: manyVorbisPackets(100), type: 4 }),
      tail]);
    assert.equal(anonOgg(legitVorbisMin).length, legitVorbisMin.length,
      "vorbis minimum advance per packet whole");
    // Clearing exactly at the minimum after granule -1 pages is
    // plausible: two pending Vorbis packets, advance 64.
    const legitCleared = Buffer.concat([...vorbisHead,
      page({ seq: 3, granule: 10 * 44100, packets: [filler] }),
      page({ seq: 4, granule: NO_GRANULE, packets: [vorbisSmall()] }),
      page({ seq: 5, granule: NO_GRANULE, packets: [vorbisSmall()] }),
      page({ seq: 6, granule: 10 * 44100 + 64, packets: [], type: 4 }),
      tail]);
    assert.equal(anonOgg(legitCleared).length, legitCleared.length,
      "pending packets cleared by minimum advance whole");
    // Laundering: data on granule -1 pages, then an EMPTY page
    // repeating (or near-repeating) the last granule clears nothing
    // — the pending packets need a plausible advance.
    for (const advance of [0, 1, 32]) {
      const laundered = Buffer.concat([...vorbisHead,
        page({ seq: 3, granule: 10 * 44100, packets: [filler] }),
        page({ seq: 4, granule: NO_GRANULE, packets: [filler] }),
        page({ seq: 5, granule: NO_GRANULE, packets: [filler] }),
        page({ seq: 6, granule: 10 * 44100 + advance, packets: [], type: 4 }),
        tail]);
      assert.ok(anonOgg(laundered).length <= fallback + 4096,
        `empty granule +${advance} laundering, got ${anonOgg(laundered).length}`);
    }
    // Same with the clearing page carrying a data packet of its own
    // (three pending packets, advance 1), EOS included.
    const dataClearing = Buffer.concat([...vorbisHead,
      page({ seq: 3, granule: 10 * 44100, packets: [filler] }),
      page({ seq: 4, granule: NO_GRANULE, packets: [filler] }),
      page({ seq: 5, granule: NO_GRANULE, packets: [filler] }),
      page({ seq: 6, granule: 10 * 44100 + 1, packets: [filler], type: 4 }),
      tail]);
    assert.ok(anonOgg(dataClearing).length <= fallback + 4096,
      `near-repeat data page laundering, got ${anonOgg(dataClearing).length}`);
    // No -1 pages at all: each data page advances the granule by 1
    // over a new packet — near-repeat per page distrusts.
    const creeping = Buffer.concat([...vorbisHead,
      page({ seq: 3, granule: 10 * 44100, packets: [filler] }),
      page({ seq: 4, granule: 10 * 44100 + 1, packets: [filler] }),
      page({ seq: 5, granule: 10 * 44100 + 2, packets: [filler], type: 4 }),
      tail]);
    assert.ok(anonOgg(creeping).length <= fallback + 4096,
      `creeping granule over new packets, got ${anonOgg(creeping).length}`);
    // Many packets, advance below minimum x packets (Vorbis and
    // Opus), including from the stream start.
    const manyVorbis = Buffer.concat([...vorbisHead,
      page({ seq: 3, granule: 10 * 44100, packets: [filler] }),
      page({ seq: 4, granule: 10 * 44100 + 100 * 31, packets: manyVorbisPackets(100), type: 4 }),
      tail]);
    assert.ok(anonOgg(manyVorbis).length <= fallback + 4096,
      `100 vorbis packets advance 3100, got ${anonOgg(manyVorbis).length}`);
    const manyOpus = Buffer.concat([...opusHeadPages,
      page({ seq: 2, granule: 100 * 120 - 312, packets: manyOpusPackets(100) }),
      page({ seq: 3, granule: 100 * 120 - 312 + 11_000, packets: manyOpusPackets(100), type: 4 }),
      tail]);
    assert.ok(anonOgg(manyOpus).length <= fallback,
      `100 opus packets advance 11000, got ${anonOgg(manyOpus).length}`);
    const fromStart = Buffer.concat([...vorbisHead,
      page({ seq: 3, granule: 100, packets: manyVorbisPackets(100), type: 4 }),
      tail]);
    assert.ok(anonOgg(fromStart).length <= fallback,
      `100 packets in 100 samples from start, got ${anonOgg(fromStart).length}`);
  });

  it("duplicate tkhd/edts/elst/mvex/trex/tfhd/tfdt distrust, defaults first-stand (pass 7)", () => {
    // Short 10 s audio track with every legit singleton present
    // once (tkhd, edts/elst, mvex with a trex per track, one
    // traf with tfhd/tfdt/trun). `dup` inserts a second copy;
    // `decoy` makes the second copy claim something else.
    const build = ({ dup = null, decoy = false, fragSamples = 430,
      tfhdDefault = 0, trexDuration = 1024, filler = 1_500_000 } = {}) => {
      const mvhd = box("mvhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p;
      })());
      const tkhdBox = (dur = 10000) => box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(dur, 20); return p;
      })());
      const elstBox = (dur = 10000) => box("elst", u32(0, 1, dur, 0, 65536));
      const edtsBox = (dur = 10000) => box("edts", Buffer.concat(
        dup === "elst" ? [elstBox(), elstBox(decoy ? 232000 : 10000)] : [elstBox(dur)]));
      const mdhd = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(44100, 12); p.writeUInt32BE(441000, 16); return p;
      })());
      const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write("soun", 8); return p; })());
      const mp4a = box("mp4a", (() => {
        const p = Buffer.alloc(28); p.writeUInt16BE(2, 16); p.writeUInt32BE(44100 * 65536, 24); return p;
      })());
      const stbl = box("stbl", Buffer.concat([
        box("stsd", Buffer.concat([u32(0, 1), mp4a])),
        box("stts", Buffer.concat([u32(0, 1), u32(430, 1024)])),
        box("stsz", u32(0, 0, 430)),
      ]));
      const trakParts = [tkhdBox()];
      if (dup === "tkhd") trakParts.push(tkhdBox(decoy ? 232000 : 10000));
      trakParts.push(edtsBox());
      if (dup === "edts") trakParts.push(edtsBox(decoy ? 232000 : 10000));
      trakParts.push(box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)])));
      const trexBox = (trackId = 1, duration = trexDuration) =>
        box("trex", u32(0, trackId, 1, duration, 0, 0));
      const mvexParts = [trexBox(1), trexBox(2)]; // one trex per track
      if (dup === "trex") mvexParts.push(trexBox(1, decoy ? 1 : trexDuration));
      const mvexBox = (duration) => box("mvex", duration == null
        ? Buffer.concat(mvexParts) : trexBox(1, duration));
      const moovParts = [mvhd, box("trak", Buffer.concat(trakParts)), mvexBox(null)];
      if (dup === "mvex") moovParts.push(mvexBox(decoy ? 1 : trexDuration));
      const tfhdBox = (duration = tfhdDefault) => duration > 0
        ? box("tfhd", u32(0x020008, 1, duration)) // default-sample-duration
        : box("tfhd", u32(0x020000, 1));
      const tfdtBox = (base) => box("tfdt", u32(0, base));
      const trafParts = [tfhdBox()];
      if (dup === "tfhd") trafParts.push(tfhdBox(decoy ? 1 : tfhdDefault));
      trafParts.push(tfdtBox(decoy && dup === "tfdt" ? 232 * 44100 : 0));
      if (dup === "tfdt") trafParts.push(tfdtBox(decoy ? 0 : 0));
      trafParts.push(box("trun", u32(0, fragSamples)));
      return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")),
        box("moov", Buffer.concat(moovParts)),
        box("moof", box("traf", Buffer.concat(trafParts))),
        box("mdat", Buffer.alloc(filler, 3))]);
    };
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    // Guard: every singleton once (trex for two tracks included)
    // is corroborated short and serves whole.
    const legit = build();
    assert.equal(anonAudio(legit).length, legit.length, "legit singletons whole");
    // Every duplicate, even an identical copy, distrusts.
    for (const dup of ["tkhd", "edts", "elst", "mvex", "trex", "tfhd", "tfdt"]) {
      const full = build({ dup });
      assert.ok(anonAudio(full).length <= fallback10,
        `duplicate ${dup} distrusts, got ${anonAudio(full).length}`);
    }
    // First stands, decoys never become the reading: a second
    // tkhd/edts/elst claiming 232 s leaves the 10 s reading plus
    // distrust (audio fallback for the claim, not a 232 s cut).
    for (const dup of ["tkhd", "edts", "elst"]) {
      const full = build({ dup, decoy: true });
      assert.ok(anonAudio(full).length <= fallback10,
        `first ${dup} stands, got ${anonAudio(full).length}`);
    }
    // Fragment defaults are not last-wins: 10000 fragment samples
    // at the first trex/tfhd default duration (1024) are 232 s; a
    // decoy second trex/mvex/tfhd claiming duration 1 must not
    // shrink that to a whole-file short claim.
    for (const dup of ["trex", "mvex"]) {
      const full = build({ dup, decoy: true, fragSamples: 10000, filler: 4_000_000 });
      assert.ok(anonAudio(full).length <= fallback30,
        `first ${dup} default stands, got ${anonAudio(full).length}`);
    }
    const tfhdDecoy = build({
      dup: "tfhd", decoy: true, fragSamples: 10000,
      tfhdDefault: 1024, trexDuration: 0, filler: 4_000_000,
    });
    assert.ok(anonAudio(tfhdDecoy).length <= fallback30,
      `first tfhd default stands, got ${anonAudio(tfhdDecoy).length}`);
    // tfdt first stands both ways: a big first base decode time
    // with a decoy second tfdt at 0 still reads long; a zero first
    // with the duplicate after it distrusts the short claim.
    const tfdtDecoy = build({ dup: "tfdt", decoy: true, filler: 4_000_000 });
    assert.ok(anonAudio(tfdtDecoy).length <= fallback30,
      `first tfdt stands, got ${anonAudio(tfdtDecoy).length}`);
  });

  it("unknown-size non-Segment/Cluster WebM elements distrust and scan past (pass 7)", async () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const unknownEl = (id) => Buffer.concat([Buffer.from(id, "hex"), Buffer.from([0xff])]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = (durationTicks) => el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(durationTicks); return b; })()),
    ]));
    const audioTracks = el("1654ae6b", el("ae", Buffer.concat([
      uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_OPUS")),
    ])));
    const block = () => el("a3", Buffer.concat([
      Buffer.from([0x81, 0, 0, 0x80]), Buffer.alloc(8, 1),
    ]));
    const cluster = (ts) => el("1f43b675", Buffer.concat([uintEl("e7", ts, 4), block()]));
    const voidEl = (bytes) => Buffer.concat(
      [Buffer.from([0xec]), vint(bytes), Buffer.alloc(bytes, 4)]);
    const ebmlHead = el("1a45dfa3", uintEl("4286", 1));
    const knownSegment = (parts) => el("18538067", Buffer.concat(parts));
    const unknownSegment = (parts) => Buffer.concat([
      Buffer.from("18538067", "hex"), Buffer.from([0xff]), ...parts,
    ]);
    const shortParts = [info(10_000), audioTracks, cluster(0)];
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    // Guards: unknown-size Segment and unknown-size Cluster are
    // the legit streaming shapes and serve whole.
    const legitUnknownCluster = Buffer.concat([ebmlHead, knownSegment([
      info(10_000), audioTracks,
      Buffer.concat([unknownEl("1f43b675"), uintEl("e7", 0, 4), block(), voidEl(1_500_000)]),
    ])]);
    assert.equal(anonWebm(legitUnknownCluster).length, legitUnknownCluster.length,
      "unknown-size cluster whole");
    const legitUnknownBoth = Buffer.concat([ebmlHead, unknownSegment([
      info(10_000), audioTracks,
      Buffer.concat([unknownEl("1f43b675"), uintEl("e7", 0, 4), block(), voidEl(1_500_000)]),
    ])]);
    assert.equal(anonWebm(legitUnknownBoth).length, legitUnknownBoth.length,
      "unknown-size segment+cluster whole");
    // Any other unknown-size element distrusts, even when what
    // follows it merely repeats the short claim: Void, CRC,
    // SeekHead, Info, Tracks, Cues, Attachments, Chapters, Tags.
    for (const id of ["ec", "bf", "114d9b74", "1549a966", "1654ae6b",
      "1c53bb6b", "1941a469", "1043a770", "1254c367"]) {
      const full = Buffer.concat([ebmlHead, knownSegment([
        ...shortParts, unknownEl(id), cluster(0), voidEl(1_500_000),
      ])]);
      assert.ok(anonWebm(full).length <= fallback10,
        `unknown-size ${id} distrusts, got ${anonWebm(full).length}`);
    }
    // Unknown-size Info/Tracks as the FIRST such element: their
    // would-be children are scanned as segment siblings, the
    // short claim is distrusted, not corroborated.
    const unknownFirstInfo = Buffer.concat([ebmlHead, knownSegment([
      unknownEl("1549a966"), audioTracks, cluster(0), voidEl(1_500_000),
    ])]);
    assert.ok(anonWebm(unknownFirstInfo).length <= fallback10,
      `unknown-size first Info distrusts, got ${anonWebm(unknownFirstInfo).length}`);
    const unknownFirstTracks = Buffer.concat([ebmlHead, knownSegment([
      info(10_000), unknownEl("1654ae6b"), cluster(0), voidEl(1_500_000),
    ])]);
    assert.ok(anonWebm(unknownFirstTracks).length <= fallback10,
      `unknown-size first Tracks distrusts, got ${anonWebm(unknownFirstTracks).length}`);
    // Scan past: a long cluster hidden after an unknown-size Void
    // (and after garbage bytes inside it) is still read, so the
    // probed duration is the long one, not the short Info claim.
    const hiddenLong = Buffer.concat([ebmlHead, knownSegment([
      ...shortParts, unknownEl("ec"), Buffer.alloc(100_000, 4),
      cluster(232_000), voidEl(1_500_000),
    ])]);
    assert.ok(anonWebm(hiddenLong).length <= fallback30,
      `hidden long cluster bound, got ${anonWebm(hiddenLong).length}`);
    const hiddenSec = await resolveAudioDurationSec({
      declared: 10, buffer: hiddenLong, mimeType: "audio/webm",
    });
    assert.ok(hiddenSec >= 232, `scan past unknown Void reads long cluster, got ${hiddenSec}`);
    // Scan past at the top level: an unknown-size Void before the
    // Segment does not hide the Segment's reading.
    const voidBeforeSegment = Buffer.concat([ebmlHead, unknownEl("ec"),
      knownSegment([...shortParts, voidEl(1_500_000)])]);
    assert.ok(anonWebm(voidBeforeSegment).length <= fallback10,
      `unknown Void before Segment distrusts, got ${anonWebm(voidBeforeSegment).length}`);
    const segmentSec = await resolveAudioDurationSec({
      declared: 10, buffer: voidBeforeSegment, mimeType: "audio/webm",
    });
    assert.ok(segmentSec >= 10, `scan past top-level unknown Void, got ${segmentSec}`);
  });

  it("Ogg granule advance must cover actual Opus TOC / Vorbis mode packet durations (pass 8)", () => {
    const crcTable = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let r = n << 24;
        for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
        table[n] = r >>> 0;
      }
      return table;
    })();
    const oggCrc = (buf) => {
      let crc = 0;
      for (const byte of buf) crc = ((crc << 8) ^ crcTable[((crc >> 24) ^ byte) & 0xff]) >>> 0;
      return crc;
    };
    const page = ({ seq, granule, packets = [], type = 0 }) => {
      const segments = [];
      for (const packet of packets) {
        let left = packet.length;
        while (left >= 255) { segments.push(255); left -= 255; }
        segments.push(left);
      }
      const head = Buffer.alloc(27 + segments.length);
      head.write("OggS", 0); head[5] = type;
      head.writeBigUInt64LE(BigInt(granule), 6);
      head.writeUInt32LE(1, 14);
      head.writeUInt32LE(seq, 18);
      head[26] = segments.length;
      segments.forEach((s, k) => { head[27 + k] = s; });
      const full = Buffer.concat([head, ...packets]);
      full.writeUInt32LE(oggCrc(full), 22);
      return full;
    };
    const tail = Buffer.alloc(1_200_000, 7);
    const anonOgg = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/ogg",
    }).buffer;
    const fallback = (10 * 128_000) / 8;
    const opusHeadPages = [
      page({ seq: 0, granule: 0, packets: [opusHeadPacket()], type: 2 }),
      page({ seq: 1, granule: 0, packets: [opusTagsPacket()] }),
    ];
    const opusPacket = (toc, second = 0) => {
      const p = Buffer.alloc(40, 7); p[0] = toc; p[1] = second; return p;
    };
    // Pages hold at most 255 segments: chunk packets, granule -1
    // until the final page carries the claimed position.
    const opusFile = (packets, granule) => {
      const pages = [...opusHeadPages];
      for (let at = 0; at < packets.length; at += 100) {
        const last = at + 100 >= packets.length;
        pages.push(page({
          seq: pages.length,
          granule: last ? granule : "18446744073709551615",
          packets: packets.slice(at, at + 100),
          type: last ? 4 : 0,
        }));
      }
      return Buffer.concat([...pages, tail]);
    };
    // 500 x 20 ms packets (TOC config 31, code 0) are 10 s of audio;
    // a granule advancing only the 2.5 ms minimum per packet claims
    // 1.25 s and must not launder them into a whole short file.
    const opus20 = Array.from({ length: 500 }, () => opusPacket(0xf8));
    assert.ok(anonOgg(opusFile(opus20, 500 * 120)).length <= fallback,
      `opus 20ms packets at minimum advance, got ${anonOgg(opusFile(opus20, 500 * 120)).length}`);
    // Code 3: 6 x 20 ms frames in one packet (120 ms); code 1:
    // 2 x 20 ms frames (40 ms). Minimum advance distrusts both.
    const opusCode3 = Array.from({ length: 100 }, () => opusPacket(0xfb, 6));
    assert.ok(anonOgg(opusFile(opusCode3, 100 * 120)).length <= fallback,
      `opus code-3 packets at minimum advance, got ${anonOgg(opusFile(opusCode3, 100 * 120)).length}`);
    const opusCode1 = Array.from({ length: 250 }, () => opusPacket((19 << 3) | 1));
    assert.ok(anonOgg(opusFile(opusCode1, 250 * 120)).length <= fallback,
      `opus code-1 packets at minimum advance, got ${anonOgg(opusFile(opusCode1, 250 * 120)).length}`);
    // An invalid TOC (code 3, frame count 0) is unaccounted payload
    // however large the granule claims to be.
    const opusInvalid = Array.from({ length: 10 }, () => opusPacket(0xfb, 0));
    assert.ok(anonOgg(opusFile(opusInvalid, 10 * 48000)).length <= fallback,
      `opus invalid TOC distrusts, got ${anonOgg(opusFile(opusInvalid, 10 * 48000)).length}`);
    // Guards: exact advance less the 312-sample pre-skip, and the
    // same with a final-page end trim smaller than the last packet,
    // serve whole.
    const opusExact = opusFile(opus20, 500 * 960 - 312);
    assert.equal(anonOgg(opusExact).length, opusExact.length,
      "opus exact advance less pre-skip whole");
    const opusTrimmed = opusFile(opus20, 500 * 960 - 312 - 500);
    assert.equal(anonOgg(opusTrimmed).length, opusTrimmed.length,
      "opus exact advance less pre-skip and end trim whole");
    // Vorbis: blocksize0 256 / blocksize1 2048, modes short+long.
    // Long packets hop 1024 samples, short 128; a granule advancing
    // 32/packet (the old fixed minimum) distrusts either mode.
    const vorbisHeadPages = [
      page({ seq: 0, granule: 0, packets: [vorbisIdPacket()], type: 2 }),
      page({ seq: 1, granule: 0, packets: [vorbisCommentPacket()] }),
      page({ seq: 2, granule: 0, packets: [vorbisSetupPacket()] }),
    ];
    const vorbisPacket = (modeByte) => {
      const p = Buffer.alloc(40, 7); p[0] = modeByte; return p;
    };
    const vorbisFile = (packets, granule, headPages = vorbisHeadPages) =>
      Buffer.concat([...headPages,
        page({ seq: headPages.length, granule, packets, type: 4 }), tail]);
    const longPackets = Array.from({ length: 100 }, () => vorbisPacket(2));
    assert.ok(anonOgg(vorbisFile(longPackets, 100 * 32)).length <= fallback,
      `vorbis long-block packets at 32/packet, got ${anonOgg(vorbisFile(longPackets, 100 * 32)).length}`);
    const shortPackets = Array.from({ length: 100 }, () => vorbisPacket(0));
    assert.ok(anonOgg(vorbisFile(shortPackets, 100 * 32)).length <= fallback,
      `vorbis short-block packets at 32/packet, got ${anonOgg(vorbisFile(shortPackets, 100 * 32)).length}`);
    // Alternating long/short transitions hop 576 samples each.
    const alternating = Array.from({ length: 100 },
      (_, k) => vorbisPacket(k % 2 ? 0 : 2));
    assert.ok(anonOgg(vorbisFile(alternating, 100 * 32)).length <= fallback,
      `vorbis alternating modes at 32/packet, got ${anonOgg(vorbisFile(alternating, 100 * 32)).length}`);
    // Guards: advances covering the mode hops serve whole.
    const vorbisLongExact = vorbisFile(longPackets, 10 * 44100);
    assert.equal(anonOgg(vorbisLongExact).length, vorbisLongExact.length,
      "vorbis long-block exact advance whole");
    const vorbisShortExact = vorbisFile(shortPackets, 100 * 128);
    assert.equal(anonOgg(vorbisShortExact).length, vorbisShortExact.length,
      "vorbis short-block exact advance whole");
    // A setup packet that does not parse (or is missing) leaves the
    // mode table unknown: data after it is unaccounted, however
    // large the granule. A mode number past the setup table too.
    const fakeSetup = Buffer.alloc(600, 7); fakeSetup[0] = 5; fakeSetup.write("vorbis", 1);
    const fakeHead = [
      page({ seq: 0, granule: 0, packets: [vorbisIdPacket()], type: 2 }),
      page({ seq: 1, granule: 0, packets: [vorbisCommentPacket()] }),
      page({ seq: 2, granule: 0, packets: [fakeSetup] }),
    ];
    assert.ok(anonOgg(vorbisFile(longPackets, 10 * 44100, fakeHead)).length <= fallback,
      `vorbis unparseable setup distrusts, got ${anonOgg(vorbisFile(longPackets, 10 * 44100, fakeHead)).length}`);
    assert.ok(anonOgg(vorbisFile(longPackets, 10 * 44100, vorbisHeadPages.slice(0, 2))).length <= fallback,
      `vorbis missing setup distrusts, got ${anonOgg(vorbisFile(longPackets, 10 * 44100, vorbisHeadPages.slice(0, 2))).length}`);
    const threeModes = [
      page({ seq: 0, granule: 0, packets: [vorbisIdPacket()], type: 2 }),
      page({ seq: 1, granule: 0, packets: [vorbisCommentPacket()] }),
      page({ seq: 2, granule: 0, packets: [vorbisSetupPacket({ modes: [0, 1, 1] })] }),
    ];
    const badMode = Array.from({ length: 10 }, () => vorbisPacket(6)); // mode 3 of 3
    assert.ok(anonOgg(vorbisFile(badMode, 10 * 44100, threeModes)).length <= fallback,
      `vorbis mode past setup table distrusts, got ${anonOgg(vorbisFile(badMode, 10 * 44100, threeModes)).length}`);
  });

  it("WebM Opus block floor uses actual TOC frame durations, lacing included (pass 8)", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(10_000); return b; })()),
    ]));
    // DefaultDuration claims 2.5 ms; the TOC bytes say otherwise.
    const audioTracks = el("1654ae6b", el("ae", Buffer.concat([
      uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_OPUS")),
      uintEl("23e383", 2_500_000, 3),
    ])));
    const frame = (toc, second = 0) => {
      const p = Buffer.alloc(10, 7); p[0] = toc; p[1] = second; return p;
    };
    const block = (frames, lacing = 0) => {
      const head = [0x81, 0, 0, 0x80 | (lacing << 1)];
      if (lacing) {
        head.push(frames.length - 1);
        if (lacing === 1) { // Xiph lace sizes
          for (const f of frames.slice(0, -1)) head.push(f.length);
        } else if (lacing === 3) { // EBML lace sizes: first, then deltas
          head.push(0x80 | frames[0].length);
          for (let k = 1; k < frames.length - 1; k++) head.push(0xbf); // delta 0
        }
      }
      return el("a3", Buffer.concat([Buffer.from(head), ...frames]));
    };
    const webm = (blocks) => Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      el("18538067", Buffer.concat([
        info, audioTracks,
        el("1f43b675", Buffer.concat([uintEl("e7", 0, 4), ...blocks])),
        el("ec", Buffer.alloc(1_500_000, 4)),
      ])),
    ]);
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    // 10000 blocks x 20 ms TOC = 200 s; Info/DefaultDuration/stored
    // claim 10 s and the old 2.5 ms floor read only 25 s.
    const many20 = webm(Array.from({ length: 10_000 }, () => block([frame(0xf8)])));
    assert.ok(anonWebm(many20).length <= fallback30,
      `webm opus 20ms block floor, got ${anonWebm(many20).length}`);
    // Laced blocks: 1000 blocks x 10 frames x 20 ms = 200 s under
    // every lacing type.
    for (const lacing of [1, 2, 3]) {
      const laced = webm(Array.from({ length: 1000 },
        () => block(Array.from({ length: 10 }, () => frame(0xf8)), lacing)));
      assert.ok(anonWebm(laced).length <= fallback30,
        `webm opus lacing ${lacing} floor, got ${anonWebm(laced).length}`);
    }
    // Invalid TOC and lace sizes running past the block distrust.
    const invalid = webm([block([frame(0xfb, 0)])]);
    assert.ok(anonWebm(invalid).length <= fallback10,
      `webm opus invalid TOC distrusts, got ${anonWebm(invalid).length}`);
    const badLace = webm([el("a3", Buffer.concat([
      Buffer.from([0x81, 0, 0, 0x82, 1, 200]), frame(0xf8),
    ]))]);
    assert.ok(anonWebm(badLace).length <= fallback10,
      `webm opus lace past block distrusts, got ${anonWebm(badLace).length}`);
    // Guards: 500 x 20 ms and 4000 x 2.5 ms are the claimed 10 s.
    const legit20 = webm(Array.from({ length: 500 }, () => block([frame(0xf8)])));
    assert.equal(anonWebm(legit20).length, legit20.length, "webm opus 20ms exact whole");
    const legitMin = webm(Array.from({ length: 4000 }, () => block([frame(0x80)])));
    assert.equal(anonWebm(legitMin).length, legitMin.length, "webm opus 2.5ms exact whole");
  });

  it("MP4 Opus sample floor uses actual TOC frame durations at sample offsets (pass 8)", () => {
    const opusEntry = box("Opus", (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16);
      p.writeUInt32BE(48000 * 65536, 24);
      const dops = box("dOps", Buffer.concat([
        Buffer.from([0, 2]), (() => { const b = Buffer.alloc(2); b.writeUInt16BE(312); return b; })(),
        u32(48000), Buffer.alloc(3),
      ]));
      return Buffer.concat([p, dops]);
    })());
    const sampleBytes = (samples, toc, size = 10) => Buffer.concat(
      Array.from({ length: samples }, () => {
        const p = Buffer.alloc(size, 7); p[0] = toc; return p;
      }));
    // Non-fragmented: stsc/stco/stsz locate the samples in mdat.
    const opusMp4 = ({ samples = 500, toc = 0xf8, locate = true,
      sizeTable = true } = {}) => {
      const mvhd = box("mvhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p;
      })());
      const tkhd = box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p;
      })());
      const mdhd = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(48000, 12); p.writeUInt32BE(480000, 16); return p;
      })());
      const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write("soun", 8); return p; })());
      const buildMoov = (mdatOffset) => {
        const stblParts = [
          box("stsd", Buffer.concat([u32(0, 1), opusEntry])),
          box("stts", Buffer.concat([u32(0, 1), u32(samples, 120)])),
          sizeTable
            ? box("stsz", u32(0, 10, samples))
            : box("stsz", u32(0, 0, samples)), // count, no size entries
        ];
        if (locate) {
          stblParts.push(box("stsc", Buffer.concat([u32(0, 1), u32(1, samples, 1)])));
          stblParts.push(box("stco", Buffer.concat([u32(0, 1), u32(mdatOffset)])));
        }
        const trak = box("trak", Buffer.concat([tkhd,
          box("mdia", Buffer.concat([mdhd, hdlr,
            box("minf", box("stbl", Buffer.concat(stblParts)))]))]));
        return box("moov", Buffer.concat([mvhd, trak]));
      };
      const ftyp = box("ftyp", Buffer.from("isom0000isom"));
      const moovLen = buildMoov(0).length;
      const moov = buildMoov(ftyp.length + moovLen + 8);
      return Buffer.concat([ftyp, moov,
        box("mdat", sampleBytes(samples, toc)),
        box("free", Buffer.alloc(1_500_000, 3))]);
    };
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    // 10000 samples x 20 ms TOC = 200 s; stts delta and the old
    // floor read 120 samples/sample = 25 s, headers claim 10 s.
    const many20 = opusMp4({ samples: 10_000 });
    assert.ok(anonAudio(many20).length <= fallback30,
      `mp4 opus 20ms sample floor, got ${anonAudio(many20).length}`);
    // Samples that cannot be located (no stsc/stco, or a size table
    // with no entries) leave the actual durations unproven.
    const unlocated = opusMp4({ locate: false });
    assert.ok(anonAudio(unlocated).length <= fallback10,
      `mp4 opus unlocated samples distrust, got ${anonAudio(unlocated).length}`);
    const noSizes = opusMp4({ sizeTable: false });
    assert.ok(anonAudio(noSizes).length <= fallback10,
      `mp4 opus missing sample sizes distrust, got ${anonAudio(noSizes).length}`);
    // Guards: 500 x 20 ms and 4000 x 2.5 ms are the claimed 10 s.
    const legit20 = opusMp4({});
    assert.equal(anonAudio(legit20).length, legit20.length, "mp4 opus 20ms exact whole");
    const legitMin = opusMp4({ samples: 4000, toc: 0x80 });
    assert.equal(anonAudio(legitMin).length, legitMin.length, "mp4 opus 2.5ms exact whole");
    // Fragmented: trun data-offset locates samples after the moof;
    // trun durations claim 120/sample, TOC bytes say 20 ms.
    const opusFrag = ({ samples = 500 } = {}) => {
      const mvhd = box("mvhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p;
      })());
      const tkhd = box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p;
      })());
      const mdhd = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(48000, 12); p.writeUInt32BE(480000, 16); return p;
      })());
      const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write("soun", 8); return p; })());
      const stbl = box("stbl", Buffer.concat([
        box("stsd", Buffer.concat([u32(0, 1), opusEntry])),
        box("stts", u32(0, 0)),
        box("stsz", u32(0, 0, 0)),
      ]));
      const trak = box("trak", Buffer.concat([tkhd,
        box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)]))]));
      const mvex = box("mvex", box("trex", u32(0, 1, 1, 120, 10, 0)));
      const moov = box("moov", Buffer.concat([mvhd, trak, mvex]));
      const buildMoof = (dataOffset) => box("moof", Buffer.concat([
        box("mfhd", u32(0, 1)),
        box("traf", Buffer.concat([
          // default-base-is-moof + default duration/size
          box("tfhd", u32(0x020018, 1, 120, 10)),
          box("tfdt", u32(0, 0)),
          box("trun", Buffer.concat([
            u32(0x000101, samples, dataOffset),
            ...Array.from({ length: samples }, () => u32(120)),
          ])),
        ])),
      ]));
      const moofLen = buildMoof(0).length;
      const moof = buildMoof(moofLen + 8); // samples start in mdat payload
      return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")), moov, moof,
        box("mdat", sampleBytes(samples, 0xf8)),
        box("free", Buffer.alloc(1_500_000, 3))]);
    };
    const fragMany = opusFrag({ samples: 10_000 });
    assert.ok(anonAudio(fragMany).length <= fallback30,
      `fmp4 opus 20ms sample floor, got ${anonAudio(fragMany).length}`);
    const fragLegit = opusFrag({});
    assert.equal(anonAudio(fragLegit).length, fragLegit.length,
      "fmp4 opus 20ms exact whole");
  });

  it("malformed WebM/MP4 header termination with substantial remaining bytes distrusts (pass 8)", () => {
    const fallback10 = (10 * 128_000) / 8;
    // --- WebM ---
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(10_000); return b; })()),
    ]));
    const trackEntry = el("ae", Buffer.concat([
      uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_OPUS")),
    ]));
    const audioTracks = el("1654ae6b", trackEntry);
    const block = el("a3", Buffer.concat([
      Buffer.from([0x81, 0, 0, 0x80, 0xf8]), Buffer.alloc(8, 1),
    ]));
    const cluster = el("1f43b675", Buffer.concat([uintEl("e7", 0, 4), block]));
    const voidEl = (bytes) => el("ec", Buffer.alloc(bytes, 4));
    const webm = (parts) => Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      el("18538067", Buffer.concat(parts)),
    ]);
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const shortParts = [info, audioTracks, cluster];
    // Guard: well-formed short file, and one with only a small
    // trailing garbage tail, serve whole.
    const legitWebm = webm([...shortParts, voidEl(1_500_000)]);
    assert.equal(anonWebm(legitWebm).length, legitWebm.length, "legit webm whole");
    const smallTail = webm([...shortParts, voidEl(1_500_000), Buffer.alloc(100, 0)]);
    assert.equal(anonWebm(smallTail).length, smallTail.length,
      "small trailing garbage whole");
    // A malformed element header (0x00 ID) terminating the segment
    // walk with 1.5 MB unexamined after it distrusts.
    const garbage = webm([...shortParts, Buffer.alloc(1_500_000, 0)]);
    assert.ok(anonWebm(garbage).length <= fallback10,
      `webm malformed header termination, got ${anonWebm(garbage).length}`);
    // An element claiming far past the segment end swallows the
    // remaining bytes unexamined: distrust.
    const oversize = webm([...shortParts,
      Buffer.concat([Buffer.from([0xec]), vint(10_000_000), Buffer.alloc(1_500_000, 4)])]);
    assert.ok(anonWebm(oversize).length <= fallback10,
      `webm oversize element, got ${anonWebm(oversize).length}`);
    // Malformed termination nested inside Tracks, with substantial
    // unexamined bytes in that parent, distrusts even though the
    // cluster after Tracks still reads.
    const nestedTracks = el("1654ae6b",
      Buffer.concat([trackEntry, Buffer.alloc(100_000, 0)]));
    const nested = webm([info, nestedTracks, cluster, voidEl(1_500_000)]);
    assert.ok(anonWebm(nested).length <= fallback10,
      `webm nested malformed termination, got ${anonWebm(nested).length}`);
    // --- MP4 ---
    const legitMp4 = mp4Track({ filler: 1_500_000 });
    assert.equal(anonAudio(legitMp4).length, legitMp4.length, "legit mp4 whole");
    const shortMp4 = mp4Track({ filler: 0 });
    const smallTailMp4 = Buffer.concat([legitMp4, Buffer.alloc(100, 0)]);
    assert.equal(anonAudio(smallTailMp4).length, smallTailMp4.length,
      "mp4 small trailing garbage whole");
    // Box header with size smaller than the header, then 1.5 MB
    // unexamined: the box walk terminates there and distrusts.
    const badSize = Buffer.alloc(8); badSize.writeUInt32BE(4, 0); badSize.write("free", 4);
    const malformed = Buffer.concat([shortMp4, badSize, Buffer.alloc(1_500_000, 3)]);
    assert.ok(anonAudio(malformed).length <= fallback10,
      `mp4 malformed header termination, got ${anonAudio(malformed).length}`);
    // A box claiming far past EOF swallows the rest unexamined.
    const bigSize = Buffer.alloc(8);
    bigSize.writeUInt32BE(100_000_000, 0); bigSize.write("free", 4);
    const oversizeMp4 = Buffer.concat([shortMp4, bigSize, Buffer.alloc(1_500_000, 3)]);
    assert.ok(anonAudio(oversizeMp4).length <= fallback10,
      `mp4 oversize box, got ${anonAudio(oversizeMp4).length}`);
    // Raw filler with no box header at all is the same shape.
    const rawFiller = Buffer.concat([shortMp4, Buffer.alloc(1_500_000, 3)]);
    assert.ok(anonAudio(rawFiller).length <= fallback10,
      `mp4 raw filler termination, got ${anonAudio(rawFiller).length}`);
    // Malformed termination nested inside moov: a bad box header
    // with substantial unexamined bytes left in the parent.
    const mvhd = box("mvhd", (() => {
      const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p;
    })());
    const tkhd = box("tkhd", (() => {
      const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p;
    })());
    const mdhd = box("mdhd", (() => {
      const p = Buffer.alloc(24); p.writeUInt32BE(44100, 12); p.writeUInt32BE(441000, 16); return p;
    })());
    const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write("soun", 8); return p; })());
    const mp4a = box("mp4a", (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16);
      p.writeUInt32BE(44100 * 65536, 24); return p;
    })());
    const stbl = box("stbl", Buffer.concat([
      box("stsd", Buffer.concat([u32(0, 1), mp4a])),
      box("stts", Buffer.concat([u32(0, 1), u32(430, 1024)])),
      box("stsz", u32(0, 0, 430)),
    ]));
    const trak = box("trak", Buffer.concat([tkhd,
      box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)]))]));
    const nestedMp4 = Buffer.concat([
      box("ftyp", Buffer.from("isom0000isom")),
      box("moov", Buffer.concat([mvhd, trak, badSize, Buffer.alloc(100_000, 3)])),
      box("mdat", Buffer.alloc(1_500_000, 3)),
    ]);
    assert.ok(anonAudio(nestedMp4).length <= fallback10,
      `mp4 nested malformed termination, got ${anonAudio(nestedMp4).length}`);
    const nestedOversize = Buffer.concat([
      box("ftyp", Buffer.from("isom0000isom")),
      box("moov", Buffer.concat([mvhd, trak, bigSize, Buffer.alloc(100_000, 3)])),
      box("mdat", Buffer.alloc(1_500_000, 3)),
    ]);
    assert.ok(anonAudio(nestedOversize).length <= fallback10,
      `mp4 nested oversize box, got ${anonAudio(nestedOversize).length}`);
  });

  it("out-of-order traf boxes distrust, fragment reading still counts (pass 8)", () => {
    // Short 10 s fragmented audio track. `order` spells the traf
    // children; spec order is tfhd, tfdt, trun(s), sdtp.
    const build = (order, { tfdtBase = 0, fragSamples = 430 } = {}) => {
      const mvhd = box("mvhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p;
      })());
      const tkhd = box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p;
      })());
      const mdhd = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(44100, 12); p.writeUInt32BE(441000, 16); return p;
      })());
      const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write("soun", 8); return p; })());
      const mp4a = box("mp4a", (() => {
        const p = Buffer.alloc(28); p.writeUInt16BE(2, 16);
        p.writeUInt32BE(44100 * 65536, 24); return p;
      })());
      const stbl = box("stbl", Buffer.concat([
        box("stsd", Buffer.concat([u32(0, 1), mp4a])),
        box("stts", Buffer.concat([u32(0, 1), u32(430, 1024)])),
        box("stsz", u32(0, 0, 430)),
      ]));
      const trak = box("trak", Buffer.concat([tkhd,
        box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)]))]));
      const mvex = box("mvex", box("trex", u32(0, 1, 1, 1024, 0, 0)));
      const parts = {
        tfhd: box("tfhd", u32(0x020000, 1)),
        tfdt: box("tfdt", u32(0, tfdtBase)),
        trun: box("trun", u32(0, fragSamples)),
        sdtp: box("sdtp", Buffer.alloc(430, 0)),
      };
      return Buffer.concat([
        box("ftyp", Buffer.from("isom0000isom")),
        box("moov", Buffer.concat([mvhd, trak, mvex])),
        box("moof", Buffer.concat([
          box("mfhd", u32(0, 1)),
          box("traf", Buffer.concat(order.map((name) => parts[name]))),
        ])),
        box("mdat", Buffer.alloc(1_500_000, 3)),
      ]);
    };
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    // Guards: spec order, with and without sdtp, and two truns.
    for (const order of [["tfhd", "tfdt", "trun"], ["tfhd", "tfdt", "trun", "sdtp"],
      ["tfhd", "trun", "trun"]]) {
      const legit = build(order);
      assert.equal(anonAudio(legit).length, legit.length,
        `legit traf order ${order.join(",")} whole`);
    }
    // Every out-of-order spelling distrusts the short claim.
    for (const order of [["trun", "tfhd", "tfdt"], ["tfdt", "tfhd", "trun"],
      ["tfhd", "trun", "tfdt"], ["tfhd", "sdtp", "trun"],
      ["trun", "tfdt", "tfhd"]]) {
      const full = build(order);
      assert.ok(anonAudio(full).length <= fallback10,
        `out-of-order traf ${order.join(",")} distrusts, got ${anonAudio(full).length}`);
    }
    // The fragment reading still counts when out of order: a tfdt
    // base decode time after the trun claiming 232 s is read, not
    // dropped, so the cut is the long reading's, not whole.
    const lateTfdt = build(["tfhd", "trun", "tfdt"], { tfdtBase: 232 * 44100 });
    assert.ok(anonAudio(lateTfdt).length <= fallback30,
      `late tfdt base still read, got ${anonAudio(lateTfdt).length}`);
    const earlyTrun = build(["trun", "tfhd", "tfdt"],
      { tfdtBase: 232 * 44100, fragSamples: 430 });
    assert.ok(anonAudio(earlyTrun).length <= fallback30,
      `early trun with late tfhd/tfdt still read, got ${anonAudio(earlyTrun).length}`);
  });

  it("WebM Vorbis CodecPrivate mode hops floor frames, lacing included (pass 9)", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(10_000); return b; })()),
    ]));
    // Matroska Vorbis CodecPrivate: Xiph-laced ID/comment/setup
    // header packets — a count byte (headers - 1), Xiph sizes for
    // the first two headers, then the three packets concatenated.
    const xiph = (n) => {
      const out = [];
      while (n >= 255) { out.push(255); n -= 255; }
      out.push(n);
      return out;
    };
    const codecPrivate = ({ id = vorbisIdPacket(), comment = vorbisCommentPacket(),
      setup = vorbisSetupPacket(), countByte = 2 } = {}) => Buffer.concat([
      Buffer.from([countByte, ...xiph(id.length), ...xiph(comment.length)]),
      id, comment, setup,
    ]);
    const tracksWith = (priv) => el("1654ae6b", el("ae", Buffer.concat([
      uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_VORBIS")),
      // DefaultDuration claims the 2.5 ms minimum; mode hops say more.
      uintEl("23e383", 2_500_000, 3),
      ...(priv ? [el("63a2", priv)] : []),
    ])));
    const frame = (modeByte) => {
      const p = Buffer.alloc(10, 7); p[0] = modeByte; return p;
    };
    const block = (frames, lacing = 0) => {
      const head = [0x81, 0, 0, 0x80 | (lacing << 1)];
      if (lacing) {
        head.push(frames.length - 1);
        if (lacing === 1) { // Xiph lace sizes
          for (const f of frames.slice(0, -1)) head.push(f.length);
        } else if (lacing === 3) { // EBML lace sizes: first, then deltas
          head.push(0x80 | frames[0].length);
          for (let k = 1; k < frames.length - 1; k++) head.push(0xbf); // delta 0
        }
      }
      return el("a3", Buffer.concat([Buffer.from(head), ...frames]));
    };
    const webm = (blocks, priv = codecPrivate()) => Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      el("18538067", Buffer.concat([
        info, tracksWith(priv),
        el("1f43b675", Buffer.concat([uintEl("e7", 0, 4), ...blocks])),
        el("ec", Buffer.alloc(1_500_000, 4)),
      ])),
    ]);
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    // Blocksize0 256 / blocksize1 2048, modes short+long: long
    // frames hop 1024 samples (23 ms), short 128, alternating 576.
    // 10000 long frames are 232 s; Info/DefaultDuration/stored
    // claim 10 s and the old 2.5 ms floor read only 25 s.
    const manyLong = webm(Array.from({ length: 10_000 }, () => block([frame(2)])));
    assert.ok(anonWebm(manyLong).length <= fallback30,
      `webm vorbis long-block hop floor, got ${anonWebm(manyLong).length}`);
    const alternating = webm(Array.from({ length: 10_000 },
      (_, k) => block([frame(k % 2 ? 0 : 2)])));
    assert.ok(anonWebm(alternating).length <= fallback30,
      `webm vorbis alternating hop floor, got ${anonWebm(alternating).length}`);
    // Laced blocks: 1000 blocks x 10 long frames under every lacing.
    for (const lacing of [1, 2, 3]) {
      const laced = webm(Array.from({ length: 1000 },
        () => block(Array.from({ length: 10 }, () => frame(2)), lacing)));
      assert.ok(anonWebm(laced).length <= fallback30,
        `webm vorbis lacing ${lacing} hop floor, got ${anonWebm(laced).length}`);
    }
    // Missing or unparseable CodecPrivate leaves the mode table
    // unknown: distrust, however short the claim. Shapes: absent,
    // wrong header count, Xiph sizes running past the element, a
    // setup packet that does not parse, invalid ID block sizes.
    const oneLong = [block([frame(2)])];
    assert.ok(anonWebm(webm(oneLong, null)).length <= fallback10,
      `webm vorbis missing CodecPrivate distrusts, got ${anonWebm(webm(oneLong, null)).length}`);
    const badCount = webm(oneLong, codecPrivate({ countByte: 1 }));
    assert.ok(anonWebm(badCount).length <= fallback10,
      `webm vorbis CodecPrivate count distrusts, got ${anonWebm(badCount).length}`);
    const badXiph = webm(oneLong, Buffer.concat([
      Buffer.from([2, 255, 255, 255, 255]), vorbisIdPacket(),
    ]));
    assert.ok(anonWebm(badXiph).length <= fallback10,
      `webm vorbis CodecPrivate xiph past end distrusts, got ${anonWebm(badXiph).length}`);
    const fakeSetup = Buffer.alloc(600, 7); fakeSetup[0] = 5; fakeSetup.write("vorbis", 1);
    const badSetup = webm(oneLong, codecPrivate({ setup: fakeSetup }));
    assert.ok(anonWebm(badSetup).length <= fallback10,
      `webm vorbis unparseable setup distrusts, got ${anonWebm(badSetup).length}`);
    const badBlocks = webm(oneLong,
      codecPrivate({ id: vorbisIdPacket({ block0: 11, block1: 8 }) }));
    assert.ok(anonWebm(badBlocks).length <= fallback10,
      `webm vorbis invalid ID blocks distrust, got ${anonWebm(badBlocks).length}`);
    // A mode past the setup table, a header bit on a data frame,
    // and an empty frame are not packets a decoder would accept.
    const threeModes = codecPrivate({ setup: vorbisSetupPacket({ modes: [0, 1, 1] }) });
    const badMode = webm([block([frame(6)])], threeModes); // mode 3 of 3
    assert.ok(anonWebm(badMode).length <= fallback10,
      `webm vorbis mode past table distrusts, got ${anonWebm(badMode).length}`);
    const headerBit = webm([block([frame(3)])]);
    assert.ok(anonWebm(headerBit).length <= fallback10,
      `webm vorbis header-bit frame distrusts, got ${anonWebm(headerBit).length}`);
    const emptyFrame = webm([block([Buffer.alloc(0)])]);
    assert.ok(anonWebm(emptyFrame).length <= fallback10,
      `webm vorbis empty frame distrusts, got ${anonWebm(emptyFrame).length}`);
    // Guards: hop sums matching the claimed 10 s serve whole —
    // 431 long frames (430 hops x 1024), 3446 short (3445 x 128),
    // and a comment header over 255 bytes (multi-byte Xiph size,
    // the shape real muxers write for vendor strings).
    const legitLong = webm(Array.from({ length: 431 }, () => block([frame(2)])));
    assert.equal(anonWebm(legitLong).length, legitLong.length,
      "webm vorbis long-block exact whole");
    const legitShort = webm(Array.from({ length: 3446 }, () => block([frame(0)])));
    assert.equal(anonWebm(legitShort).length, legitShort.length,
      "webm vorbis short-block exact whole");
    const bigComment = (() => {
      const p = Buffer.alloc(300, 7); p[0] = 3; p.write("vorbis", 1); return p;
    })();
    const legitXiph = webm(Array.from({ length: 431 }, () => block([frame(2)])),
      codecPrivate({ comment: bigComment }));
    assert.equal(anonWebm(legitXiph).length, legitXiph.length,
      "webm vorbis xiph comment size whole");
  });

  it("Ogg chained EOS-trim/first-hop allowances are capped cumulatively (pass 9)", () => {
    const crcTable = (() => {
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let r = n << 24;
        for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
        table[n] = r >>> 0;
      }
      return table;
    })();
    const oggCrc = (buf) => {
      let crc = 0;
      for (const byte of buf) crc = ((crc << 8) ^ crcTable[((crc >> 24) ^ byte) & 0xff]) >>> 0;
      return crc;
    };
    const page = ({ serial = 1, seq, granule, packets = [], type = 0 }) => {
      const segments = [];
      for (const packet of packets) {
        let left = packet.length;
        while (left >= 255) { segments.push(255); left -= 255; }
        segments.push(left);
      }
      const head = Buffer.alloc(27 + segments.length);
      head.write("OggS", 0); head[5] = type;
      head.writeBigUInt64LE(BigInt(granule), 6);
      head.writeUInt32LE(serial, 14);
      head.writeUInt32LE(seq, 18);
      head[26] = segments.length;
      segments.forEach((s, k) => { head[27 + k] = s; });
      const full = Buffer.concat([head, ...packets]);
      full.writeUInt32LE(oggCrc(full), 22);
      return full;
    };
    const tail = Buffer.alloc(1_200_000, 7);
    const anonOgg = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/ogg",
    }).buffer;
    const fallback = (10 * 128_000) / 8;
    const longPacket = () => {
      const p = Buffer.alloc(40, 7); p[0] = 2; return p; // long-block mode
    };
    // One chained Vorbis stream: real ID/comment/setup headers,
    // then data packets (100 to a page, granule -1 until the EOS
    // page carries the claimed position).
    const vorbisChain = ({ serial = 1, packets, granule }) => {
      const pages = [
        page({ serial, seq: 0, granule: 0, packets: [vorbisIdPacket()], type: 2 }),
        page({ serial, seq: 1, granule: 0, packets: [vorbisCommentPacket()] }),
        page({ serial, seq: 2, granule: 0, packets: [vorbisSetupPacket()] }),
      ];
      for (let at = 0; at < packets.length; at += 100) {
        const last = at + 100 >= packets.length;
        pages.push(page({
          serial, seq: pages.length,
          granule: last ? granule : "18446744073709551615",
          packets: packets.slice(at, at + 100),
          type: last ? 4 : 0,
        }));
      }
      return pages;
    };
    const opusChain = ({ serial = 1, packets, granule }) => {
      const pages = [
        page({ serial, seq: 0, granule: 0, packets: [opusHeadPacket()], type: 2 }),
        page({ serial, seq: 1, granule: 0, packets: [opusTagsPacket()] }),
      ];
      for (let at = 0; at < packets.length; at += 100) {
        const last = at + 100 >= packets.length;
        pages.push(page({
          serial, seq: pages.length,
          granule: last ? granule : "18446744073709551615",
          packets: packets.slice(at, at + 100),
          type: last ? 4 : 0,
        }));
      }
      return pages;
    };
    const chained = (chains) => Buffer.concat([...chains.flat(), tail]);
    // Each chain's allowances are legit in isolation — the zero
    // first Vorbis hop and an EOS end trim smaller than the last
    // packet — but they must not reset per chain: 200 chains of
    // two long packets trimmed to a 1-sample granule carry 200 x
    // 1024 samples of hop behind a near-zero claimed position.
    const trimChains = chained(Array.from({ length: 200 }, () =>
      vorbisChain({ packets: [longPacket(), longPacket()], granule: 1 })));
    assert.ok(anonOgg(trimChains).length <= fallback,
      `chained vorbis EOS trim laundering, got ${anonOgg(trimChains).length}`);
    assert.equal(probeAudioEvidence(trimChains).distrustShort, true,
      "chained vorbis EOS trim distrusts");
    // Single-packet chains hide behind the zero first hop alone.
    const firstHopChains = chained(Array.from({ length: 200 }, () =>
      vorbisChain({ packets: [longPacket()], granule: 1 })));
    assert.ok(anonOgg(firstHopChains).length <= fallback,
      `chained vorbis first-hop laundering, got ${anonOgg(firstHopChains).length}`);
    // Exact-hop granules still span a first block the granule
    // never accounts for, chain after chain.
    const exactChains = chained(Array.from({ length: 200 }, () =>
      vorbisChain({ packets: [longPacket(), longPacket()], granule: 1024 })));
    assert.ok(anonOgg(exactChains).length <= fallback,
      `chained vorbis exact-hop laundering, got ${anonOgg(exactChains).length}`);
    // Fresh serials instead of serial reuse are the same shape.
    const serialChains = chained(Array.from({ length: 200 }, (_, k) =>
      vorbisChain({ serial: k + 1, packets: [longPacket(), longPacket()], granule: 1 })));
    assert.ok(anonOgg(serialChains).length <= fallback,
      `appended-serial vorbis trim laundering, got ${anonOgg(serialChains).length}`);
    // Opus: one 120 ms packet per chain, granule 1 — the 312
    // pre-skip plus an end trim under the last packet clear it,
    // chain after chain.
    const opus120 = () => {
      const p = Buffer.alloc(40, 7); p[0] = 0xfb; p[1] = 6; return p;
    };
    const opusChains = chained(Array.from({ length: 100 }, () =>
      opusChain({ packets: [opus120()], granule: 1 })));
    assert.ok(anonOgg(opusChains).length <= fallback,
      `chained opus preskip/trim laundering, got ${anonOgg(opusChains).length}`);
    // Guards: legit chained streams serve whole. Three Vorbis
    // chains with a normal end trim each, and three Opus chains
    // exact less pre-skip and a small trim.
    const legitVorbisChains = chained(Array.from({ length: 3 }, () =>
      vorbisChain({
        packets: Array.from({ length: 100 }, longPacket),
        granule: 99 * 1024 - 500,
      })));
    assert.equal(anonOgg(legitVorbisChains).length, legitVorbisChains.length,
      "legit chained vorbis whole");
    const opus20 = () => {
      const p = Buffer.alloc(40, 7); p[0] = 0xf8; return p;
    };
    const legitOpusChains = chained(Array.from({ length: 3 }, () =>
      opusChain({
        packets: Array.from({ length: 500 }, opus20),
        granule: 500 * 960 - 312 - 500,
      })));
    assert.equal(anonOgg(legitOpusChains).length, legitOpusChains.length,
      "legit chained opus whole");
    // A long legit concatenation (20 tracks, each trimmed
    // normally) is not distrusted: the allowance budget grows
    // with the claimed duration it is trimming from.
    const album = Buffer.concat(Array.from({ length: 20 }, () =>
      vorbisChain({
        packets: Array.from({ length: 1000 }, longPacket),
        granule: 999 * 1024 - 500,
      })).flat());
    const albumEvidence = probeAudioEvidence(album);
    assert.equal(albumEvidence.distrustShort, false,
      "legit chained album not distrusted");
    assert.ok(albumEvidence.durationSec > 400,
      `legit chained album duration, got ${albumEvidence.durationSec}`);
  });

  it("fMP4 trun entrySize 0 is arithmetic, fragmented Opus inspection capped (pass 9)", () => {
    const opusEntry = box("Opus", (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16);
      p.writeUInt32BE(48000 * 65536, 24);
      const dops = box("dOps", Buffer.concat([
        Buffer.from([0, 2]),
        (() => { const b = Buffer.alloc(2); b.writeUInt16BE(312); return b; })(),
        u32(48000), Buffer.alloc(3),
      ]));
      return Buffer.concat([p, dops]);
    })());
    const mp4aEntry = box("mp4a", (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16);
      p.writeUInt32BE(44100 * 65536, 24); return p;
    })());
    const sampleBytes = (samples, toc, size = 10) => Buffer.concat(
      Array.from({ length: samples }, () => {
        const p = Buffer.alloc(size, 7); p[0] = toc; return p;
      }));
    // Fragmented file whose truns carry NO per-sample entries
    // (flags: data-offset only, entrySize 0): every sample takes
    // the tfhd/trex default duration and size, so a declared count
    // in the billions is a few bytes of box. Reading it must be
    // arithmetic, never a per-sample loop.
    const frag = ({ opus = true, trunCounts = [500], defaultDuration = 120,
      defaultSize = 10, samples = 500 } = {}) => {
      const timescale = opus ? 48000 : 44100;
      const mvhd = box("mvhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12); p.writeUInt32BE(10000, 16); return p;
      })());
      const tkhd = box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1, 12); p.writeUInt32BE(10000, 20); return p;
      })());
      const mdhd = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(timescale, 12);
        p.writeUInt32BE(timescale * 10, 16); return p;
      })());
      const hdlr = box("hdlr", (() => { const p = Buffer.alloc(12); p.write("soun", 8); return p; })());
      const stbl = box("stbl", Buffer.concat([
        box("stsd", Buffer.concat([u32(0, 1), opus ? opusEntry : mp4aEntry])),
        box("stts", u32(0, 0)),
        box("stsz", u32(0, 0, 0)),
      ]));
      const trak = box("trak", Buffer.concat([tkhd,
        box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)]))]));
      const mvex = box("mvex", box("trex", u32(0, 1, 1, defaultDuration, defaultSize, 0)));
      const moov = box("moov", Buffer.concat([mvhd, trak, mvex]));
      const buildMoof = (dataOffset) => box("moof", Buffer.concat([
        box("mfhd", u32(0, 1)),
        box("traf", Buffer.concat([
          // default-base-is-moof + default duration/size
          box("tfhd", u32(0x020018, 1, defaultDuration, defaultSize)),
          box("tfdt", u32(0, 0)),
          ...trunCounts.map((count) => box("trun", u32(0x000001, count, dataOffset))),
        ])),
      ]));
      const moofLen = buildMoof(0).length;
      const moof = buildMoof(moofLen + 8); // samples start in mdat payload
      return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")), moov, moof,
        box("mdat", sampleBytes(samples, 0xf8)),
        box("free", Buffer.alloc(1_500_000, 3))]);
    };
    const fallback30 = (30 * 128_000) / 8;
    const timedAnon = (full) => {
      const started = Date.now();
      const out = anonAudio(full);
      return { out, elapsedMs: Date.now() - started };
    };
    // Non-Opus: 2e9 default-duration samples in one entrySize-0
    // trun. The duration reading is arithmetic; the cut is tiny
    // and the probe does not loop per declared sample.
    const hugeMp4a = frag({
      opus: false, trunCounts: [2_000_000_000], defaultDuration: 1024, defaultSize: 0,
    });
    const a = timedAnon(hugeMp4a);
    assert.ok(a.out.length <= fallback30,
      `entrySize0 huge count cut, got ${a.out.length}`);
    assert.ok(a.elapsedMs < 5000,
      `entrySize0 huge count arithmetic, took ${a.elapsedMs}ms`);
    // Fragmented Opus: 2e9 samples at a 10-byte default size run
    // far past EOF. Inspection stops at the bytes that exist (and
    // the cumulative cap), the rest distrusts at the minimum
    // floor — again arithmetic, not a 2e9-iteration TOC loop.
    const hugeOpus = frag({ trunCounts: [2_000_000_000] });
    const b = timedAnon(hugeOpus);
    assert.ok(b.out.length <= fallback30,
      `fragmented opus huge count cut, got ${b.out.length}`);
    assert.ok(b.elapsedMs < 5000,
      `fragmented opus huge count capped, took ${b.elapsedMs}ms`);
    // Many entrySize-0 truns re-pointing at the same samples:
    // cumulative inspection is capped across truns, not per trun.
    const manyTruns = frag({
      trunCounts: Array.from({ length: 100 }, () => 20_000_000),
    });
    const c = timedAnon(manyTruns);
    assert.ok(c.out.length <= fallback30,
      `many entrySize0 truns cut, got ${c.out.length}`);
    assert.ok(c.elapsedMs < 5000,
      `many entrySize0 truns capped, took ${c.elapsedMs}ms`);
    // No default size: samples cannot be located at all, however
    // many the trun declares — distrust at the minimum floor.
    const noSize = frag({ trunCounts: [10_000], defaultSize: 0 });
    assert.ok(anonAudio(noSize).length < noSize.length,
      "fragmented opus no default size distrusts");
    assert.ok(anonAudio(noSize).length <= (25 * 128_000) / 8,
      `fragmented opus no default size fallback, got ${anonAudio(noSize).length}`);
    // Guard: entrySize-0 trun whose defaults exactly describe the
    // samples present (500 x 20 ms TOC at the data offset) is the
    // claimed 10 s and serves whole.
    const legit = frag({});
    assert.equal(anonAudio(legit).length, legit.length,
      "entrySize0 exact defaults whole");
    const legitMp4a = frag({
      opus: false, trunCounts: [430], defaultDuration: 1024, defaultSize: 0,
    });
    assert.equal(anonAudio(legitMp4a).length, legitMp4a.length,
      "entrySize0 mp4a exact whole");
  });

  it("WebM track fields count only as direct TrackEntry children, Tracks only at segment level (pass 10)", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(10_000); return b; })()),
    ]));
    const xiph = (n) => {
      const out = [];
      while (n >= 255) { out.push(255); n -= 255; }
      out.push(n);
      return out;
    };
    const priv = Buffer.concat([
      Buffer.from([2, ...xiph(30), ...xiph(16)]),
      vorbisIdPacket(), vorbisCommentPacket(), vorbisSetupPacket(),
    ]);
    const frame = () => { const p = Buffer.alloc(10, 7); p[0] = 2; return p; };
    const block = () => el("a3", Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), frame()]));
    // 431 long frames hop 430 x 1024 samples = the claimed 10 s, so
    // a track definition the probe accepts serves the file whole;
    // one it must not accept leaves the claim unproven.
    const blocks = Array.from({ length: 431 }, block);
    const webm = (segmentChildren) => Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      el("18538067", Buffer.concat([
        info, ...segmentChildren,
        el("1f43b675", Buffer.concat([uintEl("e7", 0, 4), ...blocks])),
        el("ec", Buffer.alloc(1_500_000, 4)),
      ])),
    ]);
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const fallback10 = (10 * 128_000) / 8;
    const entry = (children) => el("1654ae6b", el("ae", Buffer.concat(children)));
    const direct = [
      uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_VORBIS")),
      el("63a2", priv),
    ];
    // Guard: direct fields, plus legit Video/Audio subelements
    // carrying their own fields, serve whole.
    const legit = webm([entry([...direct,
      el("e0", uintEl("b0", 640, 2)),
      el("e1", el("b5", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(44100); return b; })())),
      el("73c5", Buffer.alloc(8, 9)), el("22b59c", Buffer.from("und")),
    ])]);
    assert.equal(anonWebm(legit).length, legit.length,
      "webm direct track fields whole");
    // CodecPrivate nested in a Video subelement is not the track's
    // CodecPrivate: a decoder never reads it there, so the Vorbis
    // mode table is unproven and the short claim distrusts.
    const nestedPrivate = webm([entry([
      uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_VORBIS")),
      el("e0", el("63a2", priv)),
    ])]);
    assert.ok(anonWebm(nestedPrivate).length <= fallback10,
      `webm nested CodecPrivate distrusts, got ${anonWebm(nestedPrivate).length}`);
    assert.equal(probeAudioEvidence(nestedPrivate).distrustShort, true,
      "webm nested CodecPrivate distrust flag");
    // CodecID nested in Audio, TrackNumber nested in Video, and
    // DefaultDuration nested in Video are likewise not track
    // fields a decoder reads.
    const nestedCodec = webm([entry([
      uintEl("d7", 1), uintEl("83", 2),
      el("e1", el("86", Buffer.from("A_VORBIS"))), el("63a2", priv),
    ])]);
    assert.ok(anonWebm(nestedCodec).length <= fallback10,
      `webm nested CodecID distrusts, got ${anonWebm(nestedCodec).length}`);
    const nestedNumber = webm([entry([
      el("e0", uintEl("d7", 1)), uintEl("83", 2),
      el("86", Buffer.from("A_VORBIS")), el("63a2", priv),
    ])]);
    assert.ok(anonWebm(nestedNumber).length <= fallback10,
      `webm nested TrackNumber distrusts, got ${anonWebm(nestedNumber).length}`);
    const nestedDefault = webm([entry([...direct,
      el("e0", uintEl("23e383", 2_500_000, 3)),
    ])]);
    assert.ok(anonWebm(nestedDefault).length <= fallback10,
      `webm nested DefaultDuration distrusts, got ${anonWebm(nestedDefault).length}`);
    // A Tracks element nested in Tags is not segment metadata:
    // its TrackEntry defines no track the blocks can belong to.
    const tagsTracks = webm([el("1254c367", entry(direct))]);
    assert.ok(anonWebm(tagsTracks).length <= fallback10,
      `webm Tracks in Tags distrusts, got ${anonWebm(tagsTracks).length}`);
    assert.equal(probeAudioEvidence(tagsTracks).distrustShort, true,
      "webm Tracks in Tags distrust flag");
    // Same for a Tracks element inside a Cluster spelled before
    // the blocks it purports to define.
    const clusterTracks = Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      el("18538067", Buffer.concat([
        info,
        el("1f43b675", Buffer.concat([uintEl("e7", 0, 4), entry(direct), ...blocks])),
        el("ec", Buffer.alloc(1_500_000, 4)),
      ])),
    ]);
    assert.ok(anonWebm(clusterTracks).length <= fallback10,
      `webm Tracks in Cluster distrusts, got ${anonWebm(clusterTracks).length}`);
  });

  it("Vorbis codebook lookup values are arithmetic, not a per-value loop (pass 10)", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(10_000); return b; })()),
    ]));
    const xiph = (n) => {
      const out = [];
      while (n >= 255) { out.push(255); n -= 255; }
      out.push(n);
      return out;
    };
    // Setup packet builder with explicit codebook shapes. Each
    // codebook: sync, dimensions, entries, ordered lengths (one
    // run covering every entry), then the lookup table header.
    const setupWith = (codebooks) => {
      const bits = [];
      const put = (value, count) => {
        for (let k = 0; k < count; k++) bits.push((value >> k) & 1);
      };
      const ilog = (x) => (x > 0 ? 32 - Math.clz32(x) : 0);
      put(codebooks.length - 1, 8);
      for (const { dimensions, entries, lookup, valueBits = 1 } of codebooks) {
        put(0x564342, 24); put(dimensions, 16); put(entries, 24);
        put(1, 1); // ordered lengths
        put(0, 5); // starting length - 1
        put(entries, ilog(entries)); // one run of every entry
        put(lookup, 4);
        if (lookup > 0) {
          put(0, 32); put(0, 32); // minimum, delta
          put(valueBits - 1, 4); put(0, 1); // value bits, sequence flag
          const values = lookup === 1
            ? Math.floor(entries ** (1 / dimensions)) : entries * dimensions;
          put(0, values * valueBits); // the lookup values themselves
        }
      }
      put(0, 6); put(0, 16); // one time config
      put(0, 6); put(1, 16); // one floor, type 1
      put(0, 5); put(0, 2); put(4, 4);
      put(0, 6); put(0, 16); // one residue, type 0
      put(0, 24); put(0, 24); put(0, 24); put(0, 6); put(0, 8);
      put(0, 3); put(0, 1);
      put(0, 6); put(0, 16); // one mapping, type 0
      put(0, 1); put(0, 1); put(0, 2);
      put(0, 8); put(0, 8); put(0, 8);
      put(1, 6); // two modes
      put(0, 1); put(0, 16); put(0, 16); put(0, 8);
      put(1, 1); put(0, 16); put(0, 16); put(0, 8);
      put(1, 1); // framing
      const body = Buffer.alloc(Math.ceil(bits.length / 8));
      bits.forEach((bit, k) => { body[k >> 3] |= bit << (k & 7); });
      return Buffer.concat([Buffer.from([5]), Buffer.from("vorbis"), body]);
    };
    const webmWithSetup = (setup, frames = 431) => {
      const priv = Buffer.concat([
        Buffer.from([2, ...xiph(30), ...xiph(16)]),
        vorbisIdPacket(), vorbisCommentPacket(), setup,
      ]);
      const frame = () => { const p = Buffer.alloc(10, 7); p[0] = 2; return p; };
      const block = () => el("a3", Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), frame()]));
      return Buffer.concat([
        el("1a45dfa3", uintEl("4286", 1)),
        el("18538067", Buffer.concat([
          info,
          el("1654ae6b", el("ae", Buffer.concat([
            uintEl("d7", 1), uintEl("83", 2), el("86", Buffer.from("A_VORBIS")),
            el("63a2", priv),
          ]))),
          el("1f43b675", Buffer.concat([
            uintEl("e7", 0, 4), ...Array.from({ length: frames }, block),
          ])),
          el("ec", Buffer.alloc(1_500_000, 4)),
        ])),
      ]);
    };
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const fallback10 = (10 * 128_000) / 8;
    // Guards: real lookup tables parse exactly — lookup type 1
    // with values = floor(entries^(1/dimensions)) (10 entries,
    // 2 dimensions -> 3 values, not 4) and lookup type 2 with
    // entries x dimensions values — and the exact-hop file
    // serves whole.
    const legitLookup1 = webmWithSetup(setupWith([
      { dimensions: 2, entries: 10, lookup: 1, valueBits: 3 },
    ]));
    assert.equal(anonWebm(legitLookup1).length, legitLookup1.length,
      "vorbis lookup1 exact whole");
    const legitLookup2 = webmWithSetup(setupWith([
      { dimensions: 2, entries: 3, lookup: 2, valueBits: 2 },
    ]));
    assert.equal(anonWebm(legitLookup2).length, legitLookup2.length,
      "vorbis lookup2 exact whole");
    // Crafted: a codebook claiming dimensions 1 and 16,777,215
    // entries under lookup type 1, so the value count is the
    // entry count. The values themselves are not in the packet
    // (the setup is a few dozen bytes), so the table cannot
    // parse and the claim distrusts — but counting the values
    // must be arithmetic, not 16.7M exponentiations, and that
    // cost must not repeat per track: 40 track entries carrying
    // the same crafted CodecPrivate are a few KB of file.
    const craftedSetup = (() => {
      const bits = [];
      const put = (value, count) => {
        for (let k = 0; k < count; k++) bits.push((value >> k) & 1);
      };
      put(0, 8); // one codebook
      put(0x564342, 24); put(1, 16); put(0xffffff, 24);
      put(1, 1); put(0, 5); put(0xffffff, 24); // ordered, one run
      put(1, 4); // lookup type 1
      put(0, 32); put(0, 32); put(0, 4); put(0, 1);
      // No lookup values follow.
      const body = Buffer.alloc(Math.ceil(bits.length / 8));
      bits.forEach((bit, k) => { body[k >> 3] |= bit << (k & 7); });
      return Buffer.concat([Buffer.from([5]), Buffer.from("vorbis"), body]);
    })();
    const craftedPriv = Buffer.concat([
      Buffer.from([2, ...xiph(30), ...xiph(16)]),
      vorbisIdPacket(), vorbisCommentPacket(), craftedSetup,
    ]);
    const crafted = Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      el("18538067", Buffer.concat([
        info,
        el("1654ae6b", Buffer.concat(Array.from({ length: 40 }, (_, k) =>
          el("ae", Buffer.concat([
            uintEl("d7", k + 1), uintEl("83", 2),
            el("86", Buffer.from("A_VORBIS")), el("63a2", craftedPriv),
          ]))))),
        el("1f43b675", Buffer.concat([
          uintEl("e7", 0, 4),
          el("a3", Buffer.concat([
            Buffer.from([0x81, 0, 0, 0x80]),
            (() => { const p = Buffer.alloc(10, 7); p[0] = 2; return p; })(),
          ])),
        ])),
        el("ec", Buffer.alloc(1_500_000, 4)),
      ])),
    ]);
    const started = Date.now();
    const out = anonWebm(crafted);
    const elapsedMs = Date.now() - started;
    assert.ok(out.length <= fallback10,
      `vorbis crafted lookup distrusts, got ${out.length}`);
    assert.ok(elapsedMs < 5000,
      `vorbis lookup values arithmetic, took ${elapsedMs}ms`);
  });

  it("entry-bearing truns are capped cumulatively, arithmetic past the cap (pass 10)", () => {
    const entryBox = (codec, rate) => box(codec, (() => {
      const p = Buffer.alloc(28); p.writeUInt16BE(2, 16);
      p.writeUInt32BE(rate * 65536, 24); return p;
    })());
    const trak = (id, codec, rate, timescale, hdlrKind) => {
      const tkhd = box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(id, 12);
        p.writeUInt32BE(10000, 20); return p;
      })());
      const mdhd = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(timescale, 12);
        p.writeUInt32BE(timescale * 10, 16); return p;
      })());
      const hdlr = box("hdlr", (() => {
        const p = Buffer.alloc(12); p.write(hdlrKind, 8); return p;
      })());
      const stbl = box("stbl", Buffer.concat([
        box("stsd", Buffer.concat([u32(0, 1), entryBox(codec, rate)])),
        box("stts", u32(0, 0)), box("stsz", u32(0, 0, 0)),
      ]));
      return box("trak", Buffer.concat([tkhd,
        box("mdia", Buffer.concat([mdhd, hdlr, box("minf", stbl)]))]));
    };
    const mvhd = box("mvhd", (() => {
      const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12);
      p.writeUInt32BE(10000, 16); return p;
    })());
    // trun with per-sample entries: flags select which fields
    // each entry carries; `entries` is the raw entry table.
    const trun = (flags, count, entries, dataOffset = 0) =>
      box("trun", Buffer.concat([u32(flags, count, dataOffset), entries]));
    const repeated = (pattern, count) =>
      Buffer.alloc(pattern.length * count).fill(pattern);
    const fragFile = ({ tracks, trex, trafs, mdatBytes = 5000 }) => {
      const moov = box("moov", Buffer.concat([
        mvhd, ...tracks, box("mvex", Buffer.concat(trex)),
      ]));
      const buildMoof = (dataOffset) => box("moof", Buffer.concat([
        box("mfhd", u32(0, 1)), ...trafs(dataOffset),
      ]));
      const moof = buildMoof(buildMoof(0).length + 8);
      const samples = Buffer.alloc(mdatBytes, 7);
      for (let at = 0; at + 10 <= mdatBytes; at += 10) samples[at] = 0xf8;
      return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")), moov, moof,
        box("mdat", samples), box("free", Buffer.alloc(1_500_000, 3))]);
    };
    const tfhd = (id, duration, size) =>
      box("tfhd", u32(0x020018, id, duration, size));
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    // Guard: entry-bearing truns that exactly describe the
    // samples present serve whole — Opus size entries read at
    // their TOC durations, mp4a duration entries summed.
    const legitOpus = fragFile({
      tracks: [trak(1, "Opus", 48000, 48000, "soun")],
      trex: [box("trex", u32(0, 1, 1, 120, 10, 0))],
      trafs: (off) => [box("traf", Buffer.concat([
        tfhd(1, 120, 10), box("tfdt", u32(0, 0)),
        trun(0x201, 500, repeated(u32(10), 500), off),
      ]))],
    });
    assert.equal(anonAudio(legitOpus).length, legitOpus.length,
      "entry-bearing opus trun exact whole");
    const legitMp4a = fragFile({
      tracks: [trak(1, "mp4a", 44100, 44100, "soun")],
      trex: [box("trex", u32(0, 1, 1, 1024, 0, 0))],
      trafs: (off) => [box("traf", Buffer.concat([
        tfhd(1, 1024, 0), box("tfdt", u32(0, 0)),
        trun(0x101, 430, repeated(u32(1024), 430), off),
      ]))],
    });
    assert.equal(anonAudio(legitMp4a).length, legitMp4a.length,
      "entry-bearing mp4a trun exact whole");
    // Huge entry-bearing Opus trun: 30M size entries present in
    // the box. Detail work (looping and materialising the size
    // table) is capped cumulatively; the rest is counted and
    // floored arithmetically and distrusted, never iterated or
    // stored. The floor still cuts the 10 s claim.
    const hugeOpus = fragFile({
      tracks: [trak(1, "Opus", 48000, 48000, "soun")],
      trex: [box("trex", u32(0, 1, 1, 120, 10, 0))],
      trafs: (off) => [box("traf", Buffer.concat([
        tfhd(1, 120, 10), box("tfdt", u32(0, 0)),
        trun(0x201, 30_000_000, repeated(u32(10), 30_000_000), off),
      ]))],
    });
    const started = Date.now();
    const hugeOut = anonAudio(hugeOpus);
    const elapsedMs = Date.now() - started;
    assert.ok(hugeOut.length <= fallback30,
      `entry-bearing huge trun cut, got ${hugeOut.length}`);
    assert.ok(elapsedMs < 5000,
      `entry-bearing huge trun capped, took ${elapsedMs}ms`);
    // Past the cap distrusts even when the arithmetic floor is
    // short: a subtitle track with 6M duration entries beside a
    // proven 10 s audio track. Read in full it corroborates the
    // claim (ceiling cut only); capped, the uninspected entries
    // are unproven and the fallback bound binds.
    const subtitleHuge = fragFile({
      tracks: [trak(1, "mp4a", 44100, 44100, "soun"),
        trak(2, "tx3g", 0, 1000, "text")],
      trex: [box("trex", u32(0, 1, 1, 1024, 0, 0)),
        box("trex", u32(0, 2, 1, 0, 0, 0))],
      trafs: (off) => [
        box("traf", Buffer.concat([
          tfhd(1, 1024, 0), box("tfdt", u32(0, 0)),
          box("trun", u32(0x000001, 430, off)),
        ])),
        box("traf", Buffer.concat([
          tfhd(2, 0, 0), box("tfdt", u32(0, 0)),
          trun(0x101, 6_000_000, repeated(u32(1), 6_000_000), off),
        ])),
      ],
    });
    assert.ok(anonAudio(subtitleHuge).length <= fallback10,
      `entry-bearing past cap distrusts, got ${anonAudio(subtitleHuge).length}`);
  });

  it("stsc mapping is linear and duplicate groups cannot crash the probe (pass 10)", () => {
    // Opus track whose stsc/stco tables are the variable: entries
    // map chunks to description 1, every chunk offset points at
    // one valid 20 ms TOC sample, stsz is uniform 10 bytes.
    const opusStsc = ({ stscEntries, chunks, sampleCount }) => {
      const mvhd = box("mvhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1000, 12);
        p.writeUInt32BE(10000, 16); return p;
      })());
      const tkhd = box("tkhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(1, 12);
        p.writeUInt32BE(10000, 20); return p;
      })());
      const mdhd = box("mdhd", (() => {
        const p = Buffer.alloc(24); p.writeUInt32BE(48000, 12);
        p.writeUInt32BE(480000, 16); return p;
      })());
      const hdlr = box("hdlr", (() => {
        const p = Buffer.alloc(12); p.write("soun", 8); return p;
      })());
      const opusEntry = box("Opus", (() => {
        const p = Buffer.alloc(28); p.writeUInt16BE(2, 16);
        p.writeUInt32BE(48000 * 65536, 24); return p;
      })());
      const buildMoov = (sampleOffset) => box("moov", Buffer.concat([mvhd,
        box("trak", Buffer.concat([tkhd, box("mdia", Buffer.concat([
          mdhd, hdlr, box("minf", box("stbl", Buffer.concat([
            box("stsd", Buffer.concat([u32(0, 1), opusEntry])),
            box("stts", Buffer.concat([u32(0, 1), u32(sampleCount, 960)])),
            box("stsz", u32(0, 10, sampleCount)),
            box("stsc", Buffer.concat([u32(0, stscEntries.length),
              ...stscEntries.map(([f, s, d]) => u32(f, s, d))])),
            box("stco", Buffer.concat([u32(0, chunks),
              ...Array.from({ length: chunks }, () => u32(sampleOffset))])),
          ]))),
        ]))])),
      ]));
      const ftyp = box("ftyp", Buffer.from("isom0000isom"));
      const sampleOffset = ftyp.length + buildMoov(0).length + 8;
      const sample = Buffer.alloc(10, 7); sample[0] = 0xf8;
      return Buffer.concat([ftyp, buildMoov(sampleOffset),
        box("mdat", sample), box("free", Buffer.alloc(1_500_000, 3))]);
    };
    const fallback30 = (30 * 128_000) / 8;
    // Guard: 500 chunks x 1 sample at 20 ms is the claimed 10 s.
    const legit = opusStsc({
      stscEntries: [[1, 1, 1]], chunks: 500, sampleCount: 500,
    });
    assert.equal(anonAudio(legit).length, legit.length,
      "stsc opus exact whole");
    // Quadratic shape: 60k stsc entries, one per chunk, 60k
    // chunks. Rescanning the entry table for every chunk is
    // ~1.8B iterations behind ~1 MB of tables; walking the
    // sorted entries once alongside the chunks is linear. The
    // TOC floor (1200 s) still cuts the 10 s claim.
    const many = opusStsc({
      stscEntries: Array.from({ length: 60_000 }, (_, k) => [k + 1, 1, 1]),
      chunks: 60_000, sampleCount: 60_000,
    });
    const started = Date.now();
    const manyOut = anonAudio(many);
    const elapsedMs = Date.now() - started;
    assert.ok(manyOut.length <= fallback30,
      `stsc many entries cut, got ${manyOut.length}`);
    assert.ok(elapsedMs < 5000,
      `stsc mapping linear, took ${elapsedMs}ms`);
    // Spread crash: 400k duplicate firstChunk entries in one
    // group. Math.max(...group) overflows the argument stack
    // and throws out of the probe; the maximum is a loop.
    const duplicate = opusStsc({
      stscEntries: Array.from({ length: 400_000 }, () => [1, 1, 1]),
      chunks: 1, sampleCount: 1,
    });
    const duplicateOut = anonAudio(duplicate);
    assert.ok(duplicateOut.length <= (30 * 512_000) / 8,
      `stsc duplicate group no crash, got ${duplicateOut.length}`);
  });

  it("WebM codec list is capped and deduped, per-block checks bounded (pass 11)", () => {
    const vint = (len) => {
      if (len < 127) return Buffer.from([0x80 | len]);
      if (len < 16383) return Buffer.from([0x40 | (len >> 8), len & 0xff]);
      if (len < 2097151) return Buffer.from([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
      return Buffer.from([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
    };
    const el = (id, payload) => Buffer.concat([Buffer.from(id, "hex"), vint(payload.length), payload]);
    const uintEl = (id, v, bytes = 1) => {
      const p = Buffer.alloc(bytes); p.writeUIntBE(v, 0, bytes); return el(id, p);
    };
    const info = el("1549a966", Buffer.concat([
      uintEl("2ad7b1", 1_000_000, 3),
      el("4489", (() => { const b = Buffer.alloc(8); b.writeDoubleBE(10_000); return b; })()),
    ]));
    const codecEl = (codec) => el("86", Buffer.from(codec));
    const repeated = (pattern, count) =>
      Buffer.alloc(pattern.length * count).fill(pattern);
    const opusBlock = () => {
      const frame = Buffer.alloc(10, 7); frame[0] = 0xf8; // 20 ms TOC
      return el("a3", Buffer.concat([Buffer.from([0x81, 0, 0, 0x80]), frame]));
    };
    const aacBlock = () => el("a3", Buffer.concat([
      Buffer.from([0x81, 0, 0, 0x80]), Buffer.alloc(10, 7),
    ]));
    // entries: array of codec-element buffers per TrackEntry (all
    // track 1, audio); blocks: one repeated block buffer + count.
    const webm = (entries, blockPattern, blockCount) => Buffer.concat([
      el("1a45dfa3", uintEl("4286", 1)),
      el("18538067", Buffer.concat([
        info,
        el("1654ae6b", Buffer.concat(entries.map((codecEls) =>
          el("ae", Buffer.concat([
            uintEl("d7", 1), uintEl("83", 2), ...codecEls,
          ]))))),
        el("1f43b675", Buffer.concat([
          uintEl("e7", 0, 4), repeated(blockPattern, blockCount),
        ])),
        el("ec", Buffer.alloc(1_500_000, 4)),
      ])),
    ]);
    const anonWebm = (full) => sliceAnonymousPreview(full, {
      duration: 10, mediaType: "audio", mimeType: "audio/webm",
    }).buffer;
    const fallback10 = (10 * 128_000) / 8;
    const fallback30 = (30 * 128_000) / 8;
    const ceiling30 = (30 * 512_000) / 8;
    // Guards: one codec, the same codec repeated, and a same-codec
    // track redefinition all describe the claimed 10 s (500 x
    // 20 ms Opus) and serve whole; a conflicting second codec
    // distrusts to the fallback bound.
    const legit = webm([[codecEl("A_OPUS")]], opusBlock(), 500);
    assert.equal(anonWebm(legit).length, legit.length,
      "webm single codec exact whole");
    const repeatedSame = webm(
      [[codecEl("A_OPUS"), codecEl("A_OPUS"), codecEl("A_OPUS")]],
      opusBlock(), 500);
    assert.equal(anonWebm(repeatedSame).length, repeatedSame.length,
      "webm repeated same codec whole");
    const redefinedSame = webm(
      [[codecEl("A_OPUS")], [codecEl("A_OPUS")]], opusBlock(), 500);
    assert.equal(anonWebm(redefinedSame).length, redefinedSame.length,
      "webm redefined same codec whole");
    const conflicting = webm(
      [[codecEl("A_OPUS"), codecEl("A_AAC")]], opusBlock(), 500);
    assert.ok(anonWebm(conflicting).length <= fallback10,
      `webm conflicting codecs distrust, got ${anonWebm(conflicting).length}`);
    // Spread crashes: 400k repeats of one codec in an entry fed
    // Math.min(...known) at the frame floor, and 400k repeats in
    // a redefinition fed existing.codecs.push(...current) — both
    // overflow the argument stack and throw out of the probe.
    // Deduped to one stored codec, neither crashes.
    const repeatCrash = webm(
      [[repeated(codecEl("A_AAC"), 400_000)]], aacBlock(), 1);
    assert.ok(anonWebm(repeatCrash).length <= ceiling30,
      `webm repeated codec no crash, got ${anonWebm(repeatCrash).length}`);
    const redefineCrash = webm(
      [[codecEl("A_AAC")], [repeated(codecEl("A_AAC"), 400_000)]],
      aacBlock(), 1);
    assert.ok(anonWebm(redefineCrash).length <= ceiling30,
      `webm redefinition merge no crash, got ${anonWebm(redefineCrash).length}`);
    // Quadratic add: 40k distinct CodecIDs, each checked with
    // includes() over every codec stored before it. The stored
    // list is capped small (distinct past the cap distrusts), so
    // each check is bounded and the walk stays linear.
    const distinct = webm([Array.from({ length: 40_000 }, (_, k) =>
      codecEl(`A_X${String(k).padStart(6, "0")}`))], aacBlock(), 1);
    let started = Date.now();
    const distinctOut = anonWebm(distinct);
    let elapsedMs = Date.now() - started;
    assert.ok(distinctOut.length <= fallback10,
      `webm distinct codecs distrust, got ${distinctOut.length}`);
    assert.ok(elapsedMs < 5000,
      `webm codec add bounded, took ${elapsedMs}ms`);
    // Quadratic per block: 100k stored codec repeats scanned by
    // includes('A_OPUS')/includes('A_VORBIS') for each of 20k
    // blocks. Deduped storage plus per-track codec flags make
    // the per-block check O(1); the AAC frame floor (20k frames)
    // still cuts the claim to the ceiling.
    const perBlock = webm(
      [[repeated(codecEl("A_AAC"), 100_000)]], aacBlock(), 20_000);
    started = Date.now();
    const perBlockOut = anonWebm(perBlock);
    elapsedMs = Date.now() - started;
    assert.ok(perBlockOut.length <= ceiling30,
      `webm per-block codec check cut, got ${perBlockOut.length}`);
    assert.ok(elapsedMs < 5000,
      `webm per-block codec check bounded, took ${elapsedMs}ms`);
    // Past the cap the codec is not stored, but its strictest
    // reading still counts: A_OPUS spelled after 20 distinct
    // codecs still floors 10k blocks by their 20 ms TOCs (200 s)
    // under distrust, never dropped into a short claim.
    const pastCap = webm([[
      ...Array.from({ length: 20 }, (_, k) =>
        codecEl(`A_X${String(k).padStart(6, "0")}`)),
      codecEl("A_OPUS"),
    ]], opusBlock(), 10_000);
    const pastCapEvidence = probeAudioEvidence(pastCap);
    assert.equal(pastCapEvidence.distrustShort, true,
      "webm codecs past cap distrust flag");
    assert.ok(pastCapEvidence.durationSec >= 199,
      `webm past-cap opus floor, got ${pastCapEvidence.durationSec}`);
    assert.ok(anonWebm(pastCap).length <= fallback30,
      `webm past-cap opus cut, got ${anonWebm(pastCap).length}`);
  });
});
