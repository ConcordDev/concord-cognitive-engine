// An MP3 length comes from a real frame header, never from two bytes that happen
// to look like one: a wrong short length would let a signed-out visitor hear a
// whole track instead of the 30-second preview.
import { it } from "node:test";
import assert from "node:assert/strict";
import { durationFromAudioBuffer } from "../lib/artifact-transcoder.js";

// MPEG-1 layer 3, 44.1 kHz: 128 kbps frames are 417 bytes, 320 kbps are 1044.
const frame = (b2, size) => { const f = Buffer.alloc(size); f[0] = 0xff; f[1] = 0xfb; f[2] = b2; return f; };
const real = Buffer.concat(Array.from({ length: 200 }, () => frame(0x90, 417)));

it("reads the length of a real stream", () => {
  // Frame-sample sum: 200 frames x 1152 samples at 44.1 kHz.
  assert.equal(durationFromAudioBuffer(real, "audio/mpeg"), (200 * 1152) / 44100);
});
it("ignores a lone header-shaped byte pair", () => {
  const noise = Buffer.alloc(1_000_000, 0x11);
  frame(0xe0, 4).copy(noise, 50); // would read as 320 kbps: a "25 second" file
  assert.equal(durationFromAudioBuffer(noise, "audio/mpeg"), null);
});
it("skips a false match and still finds the real frames after it", () => {
  const junk = Buffer.alloc(300, 0x11);
  frame(0xe0, 4).copy(junk, 20);
  assert.equal(durationFromAudioBuffer(Buffer.concat([junk, real]), "audio/mpeg"), (200 * 1152) / 44100);
});
it("accepts a single-frame file", () => {
  assert.equal(durationFromAudioBuffer(frame(0x90, 417), "audio/mpeg"), 1152 / 44100);
});
