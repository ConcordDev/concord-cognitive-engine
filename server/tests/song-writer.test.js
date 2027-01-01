// What someone asks for has to be in the song that comes back.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { changeBrief, isSongChange, readSongBrief } from "../lib/song-brief.js";
import { writeSong } from "../lib/song-writer.js";

const HOME = { C: 0, "C#": 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
const read = (request) => readSongBrief({ request });
const write = (request, seed = 7) => writeSong(read(request), { seed });
const part = (song, role) => song.tracks.find((t) => t.role === role);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe("reading a request", () => {
  it("hears style, tempo, key and length", () => {
    const b = read("a two minute boom bap beat in F# minor at 92 bpm");
    assert.deepEqual([b.groove, b.key, b.mode, b.bpm, b.seconds], ["boom-bap", "F#", "minor", 92, 120]);
    assert.equal(read("write a jazz tune in Bb").key, "Bb");
    assert.equal(read("a song in the key of D major").key, "D");
  });
  it("does not read a key, a length or a tempo into ordinary words", () => {
    assert.equal(read("make a beat for a cat in a hat").key, null);
    assert.equal(read("a beat with 808s").seconds, null);
    assert.equal(read("a song about growing up in 1999").bpm, null);
  });
  it("puts each instrument where it was asked for, and leaves out what was refused", () => {
    const b = read("rock song with a flute melody, organ chords, no bass, and no guitar");
    assert.match(b.sounds.melody, /flute/);
    assert.match(b.sounds.chords, /organ/);
    assert.deepEqual(b.without, ["bass"]);
    assert.ok(b.banned.some((s) => /guitar/.test(s)));
  });
  it("tells a change from a new song", () => {
    for (const t of ["make it darker", "slower please", "take the drums out", "add a piano", "same beat but faster", "swap the piano for strings", "give it a different melody"]) assert.equal(isSongChange(t), true, t);
    for (const t of ["make me a darker beat", "write a new song with piano", "what is the capital of France", "play some Daft Punk"]) assert.equal(isSongChange(t), false, t);
  });
});

describe("writing it", () => {
  it("knows how loud every sound it can pick is", () => {
    const json = (f) => JSON.parse(readFileSync(new URL(`../lib/${f}`, import.meta.url)));
    const levels = json("studio-sound-levels.json");
    for (const id of Object.keys(json("studio-grooves.json").ranges)) assert.ok(levels[`rec:${id}`], id);
    const s = write("reggae with a harmonica melody");
    assert.ok(s.mixer.levels.melody > s.mixer.levels.chords, "the tune sits in front");
  });

  it("is the same song for the same words and seed", () => {
    assert.deepEqual(write("a sad piano song"), write("a sad piano song"));
    assert.notDeepEqual(part(write("a sad piano song", 1), "melody").notes, part(write("a sad piano song", 2), "melody").notes);
  });

  it("stays in key, in range and inside the song, for every style", () => {
    for (const style of ["lofi", "boom bap", "trap", "drill", "house", "deep house", "techno", "garage", "drum and bass", "afrobeats", "amapiano", "reggaeton", "funk", "r&b", "rock", "indie", "jazz", "pop", "synthwave", "reggae", "gospel", "folk", "bossa nova", "disco", "epic orchestral", "ambient"]) {
      for (const seed of [1, 2, 3]) {
        const s = write(`a ${style} instrumental`, seed);
        const beats = s.bars * 4, home = HOME[s.key];
        for (const t of s.tracks) {
          assert.ok(t.notes.length, `${style} ${t.role}`);
          for (const n of t.notes) {
            assert.ok(n.startBeat >= 0 && n.startBeat < beats + 0.01 && n.lengthBeats > 0 && n.velocity >= 1 && n.velocity <= 127);
            if (t.role === "melody" || t.role === "chords") assert.ok(SCALE[s.scale].includes((((n.pitch - home) % 12) + 12) % 12), `${style} ${t.role} ${n.pitch} in ${s.key} ${s.scale}`);
          }
        }
        assert.equal(((part(s, "melody").notes.at(-1).pitch - home) % 12 + 12) % 12, 0, `${style} ends at home`);
        assert.ok(s.durationSec >= 30 && s.durationSec <= 121, `${style} ${s.durationSec}s`);
      }
    }
  });

  it("follows the tune asked for", () => {
    const climb = [1, 2, 3, 4, 5].map((n) => { const p = part(write("piano melody that goes up", n), "melody").notes.filter((x) => x.startBeat >= 8 && x.startBeat < 24).map((x) => x.pitch); return mean(p.slice(-4)) - mean(p.slice(0, 4)); });
    const fall = [1, 2, 3, 4, 5].map((n) => { const p = part(write("piano melody that goes down", n), "melody").notes.filter((x) => x.startBeat >= 8 && x.startBeat < 24).map((x) => x.pitch); return mean(p.slice(-4)) - mean(p.slice(0, 4)); });
    assert.ok(mean(climb) > mean(fall), `${climb} / ${fall}`);
    const perBar = (s) => part(s, "melody").notes.length / s.bars;
    assert.ok(perBar(write("lofi with a busy melody")) > perBar(write("lofi with a sparse melody")));
  });

  it("plays the notes someone spells out", () => {
    const s = write("lofi beat, the melody goes E4 D4 C4 D4 E4 E4 E4");
    assert.deepEqual(part(s, "melody").notes.slice(0, 7).map((n) => n.pitch), [64, 62, 60, 62, 64, 64, 64]);
    assert.equal(`${s.key} ${s.scale}`, "C major");
  });

  it("gives moods and paces of their own", () => {
    assert.equal(write("a sad pop song").scale, "minor");
    assert.equal(write("a happy trap beat").scale, "major");
    assert.ok(write("a slow house track").bpm < write("a fast house track").bpm);
  });

  it("leaves parts out, and says when it can't give the length asked", () => {
    assert.deepEqual(write("just a solo piano piece").tracks.map((t) => t.role), ["chords", "melody"]);
    assert.equal(part(write("house track with no drums"), "drums"), undefined);
    const long = write("a 6 minute ambient piece");
    assert.ok(long.durationSec <= 121);
    assert.match(long.notes.join(" "), /two minutes is the longest/);
  });

  it("changes only what a change asks for", () => {
    const b = read("a happy pop song in G"), first = writeSong(b, { seed: 5 });
    const last = { ...b, bpm: first.bpm, bars: first.bars, key: first.key, mode: first.scale, played: first.sounds };
    const strings = writeSong(changeBrief(last, { request: "swap the piano for strings" }), { seed: 5 });
    assert.match(part(strings, "chords").preset, /strings/);
    assert.deepEqual(part(strings, "melody"), part(first, "melody"));
    const tune = writeSong(changeBrief(last, { request: "give it a different melody" }), { seed: 5 });
    assert.notDeepEqual(part(tune, "melody").notes, part(first, "melody").notes);
    assert.deepEqual(part(tune, "drums"), part(first, "drums"));
    assert.ok(writeSong(changeBrief(last, { request: "make it longer" }), { seed: 5 }).bars > first.bars);
    assert.equal(writeSong(changeBrief(last, { request: "turn it into drill" }), { seed: 5 }).bpm, 142);
  });
});
