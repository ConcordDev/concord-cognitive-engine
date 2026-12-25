// server/tests/studio-anatomy.test.js
//
// Reading a split song (engines/concord-stems/anatomy): the tempo, bars,
// drum pattern, chords, key and sections of music made here, note by note, so
// the right answers are known. The note reader's own model has a test at the
// end that runs wherever onnxruntime-node is installed.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { bestShots, findHits } from "../../engines/concord-stems/anatomy/drums.mjs";
import { findDownbeat, fitGrid } from "../../engines/concord-stems/anatomy/grid.mjs";
import { chordName, findKey, keyMask, readChords, settleKey } from "../../engines/concord-stems/anatomy/harmony.mjs";
import { restrike, takeApart } from "../../engines/concord-stems/anatomy/index.mjs";
import { oneVoice, readNotes } from "../../engines/concord-stems/anatomy/notes.mjs";
import { findSections, playing } from "../../engines/concord-stems/anatomy/sections.mjs";

const RATE = 44100;
let seed = 7;
const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

function add(x, at, seconds, fn) {
  const from = Math.round(at * RATE);
  for (let i = 0; i < seconds * RATE && from + i < x.length; i++) if (from + i >= 0) x[from + i] += fn(i / RATE);
}
const kick = (x, at) => add(x, at, 0.25, (t) => 0.9 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * (50 * t + 4 * (1 - Math.exp(-t * 40)))));
const snare = (x, at) => add(x, at, 0.2, (t) => Math.exp(-t * 25) * (0.4 * noise() + 0.4 * Math.sin(2 * Math.PI * 190 * t)));
// Noise with the lows taken out twice over, as a closed hat is.
const hat = (x, at) => { const l = [0, 0, 0]; add(x, at, 0.05, (t) => { const n = noise(); const v = n - 3 * l[0] + 3 * l[1] - l[2]; l.unshift(n); l.length = 3; return 0.08 * Math.exp(-t * 90) * v; }); };
const tone = (x, at, seconds, midi, gain) => add(x, at, seconds, (t) => gain * Math.min(1, t * 100) * Math.exp(-t * 1.5) * [1, 0.5, 0.25].reduce((s, a, h) => s + a * Math.sin(2 * Math.PI * hz(midi) * (h + 1) * t), 0));

/** Sixteen bars at `bpm`: kick on 1 and 3, snare on 2 and 4, eighth hats; Am F C G. */
function band({ bpm = 100, lead = 0.4, bars = 16 } = {}) {
  const beat = 60 / bpm;
  const length = Math.ceil((lead + bars * 4 * beat + 0.3) * RATE);
  const [drums, bass, other] = [0, 0, 0].map(() => new Float32Array(length));
  const roots = [[45, [57, 60, 64]], [41, [57, 60, 65]], [48, [55, 60, 64]], [43, [55, 59, 62]]];
  for (let b = 0; b < bars; b++) {
    const t = lead + b * 4 * beat;
    const [low, chord] = roots[b % 4];
    for (const k of [0, 2]) kick(drums, t + k * beat);
    for (const k of [1, 3]) snare(drums, t + k * beat);
    for (let k = 0; k < 8; k++) hat(drums, t + (k * beat) / 2);
    for (const k of [0, 2]) tone(bass, t + k * beat, beat * 1.8, low, 0.4);
    for (const n of chord) tone(other, t, beat * 3.9, n, 0.15);
  }
  return { drums: [drums], bass: [bass], other: [other] };
}

describe("studio anatomy: drums and bars", () => {
  const song = band();
  const hits = findHits(song.drums, RATE);

  it("hears the pattern that was played", () => {
    const count = (p) => hits.filter((h) => h.piece === p).length;
    assert.ok(Math.abs(count("kick") - 32) <= 2, `kicks: ${count("kick")}`);
    assert.ok(Math.abs(count("snare") - 32) <= 2, `snares: ${count("snare")}`);
    const kicks = hits.filter((h) => h.piece === "kick");
    assert.ok(kicks.every((h) => { const b = (h.time - 0.4) / 1.2; return Math.abs(b - Math.round(b)) < 0.03; }), "kicks land on one and three");
  });

  it("offers one hit of each drum, cut inside the song", () => {
    const shots = bestShots(hits, song.drums[0].length / RATE);
    assert.ok(shots.some((s) => s.piece === "kick") && shots.some((s) => s.piece === "snare"));
    for (const s of shots) assert.ok(s.end > s.start && s.start >= 0 && s.end <= song.drums[0].length / RATE);
  });

  it("fits the grid to the hundredth of a beat per minute and finds the one", async () => {
    const a = await takeApart(song, RATE, null);
    assert.ok(Math.abs(a.grid.bpm - 100) < 0.05, `${a.grid.bpm}`);
    assert.ok(Math.abs(a.grid.firstBar - 0.4) < 0.02 || Math.abs(a.grid.firstBar - 0.4 + 1.2) < 0.02, `bar one at ${a.grid.firstBar}`);
    assert.ok(Math.abs(a.grid.bars - 16) <= 1);
    assert.deepEqual(a.notes, { vocals: [], bass: [], other: [] }, "no note model, no invented notes");
    assert.deepEqual(a.chords, []);
  });

  it("draws no bars for sound without a pulse", async () => {
    const x = Float32Array.from({ length: RATE * 12 }, () => 0.1 * noise());
    const a = await takeApart({ other: [x] }, RATE, null);
    assert.equal(a.grid, null);
    assert.deepEqual([a.sections, a.chords, a.loops], [[], [], []]);
  });

  it("puts beats on the kicks when hats play in between", () => {
    const pulses = [];
    for (let i = 0; i < 64; i++) pulses.push({ time: 0.2 + i * 0.5, weight: 60, anchor: 100 }, { time: 0.45 + i * 0.5, weight: 120, anchor: 0 });
    const g = fitGrid(pulses, 119.5);
    assert.ok(Math.abs(g.bpm - 120) < 0.05);
    assert.ok(Math.abs(g.offset - 0.2) < 0.01, `beat at ${g.offset}`);
  });

  it("isn't thrown by drums that play as much between the beats as on them", () => {
    const pulses = [];
    for (let i = 0; i < 64; i++) for (const [at, n] of [[0, 1], [0.25, 1], ...(i % 4 === 3 ? [[0.375, 1]] : [])]) pulses.push({ time: 0.1 + i * 0.5 + at, weight: 100, anchor: at === 0 && i % 4 === 0 ? 150 : 100 * n });
    const g = fitGrid(pulses, 120);
    assert.ok(Math.abs(g.offset - 0.1) < 0.02, `beat at ${g.offset}`);
  });

  it("hears where the bar starts from the harmony", () => {
    const change = Array.from({ length: 32 }, (_, b) => (b % 4 === 2 ? 0.8 : 0.05));
    assert.equal(findDownbeat(change, new Array(32).fill(0), new Array(32).fill(0)), 2);
  });
});

describe("studio anatomy: harmony", () => {
  const chroma = (...pcs) => { const c = new Float32Array(12); for (const p of pcs) c[p] = 1; return c; };

  it("names chords, and keeps one name through a passing note", () => {
    const steps = [chroma(9, 0, 4), chroma(9, 0, 4), chroma(5, 9, 0), chroma(5, 9, 0), chroma(0, 4, 7), chroma(7, 11, 2)];
    assert.deepEqual(readChords(steps, []).map((c) => [chordName(c), c.start, c.length]), [["Am", 0, 2], ["F", 2, 2], ["C", 4, 1], ["G", 5, 1]]);
    const passing = chroma(9, 0, 4); passing[11] = 0.4;
    assert.deepEqual(readChords([chroma(9, 0, 4), passing, chroma(9, 0, 4)], []).map(chordName), ["Am"]);
  });

  it("leaves silence unnamed", () => {
    assert.deepEqual(readChords([], []), []);
    assert.deepEqual(readChords([new Float32Array(12), chroma(0, 4, 7)], []).map((c) => c.start), [1]);
  });

  it("finds the key, or says nothing when nothing stands out", () => {
    const c = new Float32Array(12); for (const [p, v] of [[9, 3], [11, 1], [0, 2.4], [2, 1.4], [4, 2.4], [5, 1.2], [7, 1.1]]) c[p] = v;
    assert.equal(`${findKey(c).name} ${findKey(c).scale}`, "A minor");
    assert.equal(findKey(new Float32Array(12)), null);
    assert.equal(findKey(new Float32Array(12).fill(1)), null);
    assert.equal(keyMask({ root: 0, scale: "major" }), 0b101010110101);
  });

  it("tells a minor song from its relative major by the chord it comes home to", () => {
    const G = { root: 7, name: "G", scale: "major", fit: 0.9 };
    const em = { root: 4, kind: "m", length: 2 };
    const settled = settleKey(G, [em, { root: 0, kind: "", length: 2 }, { root: 7, kind: "", length: 2 }, { root: 2, kind: "", length: 2 }, em]);
    assert.deepEqual([settled.name, settled.scale], ["E", "minor"]);
    assert.equal(settleKey(G, [{ root: 7, kind: "", length: 4 }, em]), G);
  });
});

describe("studio anatomy: notes and sections", () => {
  it("turns the note model's frames into notes", () => {
    const frames = 60;
    const rows = () => Array.from({ length: frames }, () => new Float32Array(88));
    const [note, onset] = [rows(), rows()];
    for (let f = 10; f < 40; f++) note[f][60 - 21] = 0.8;
    onset[10][60 - 21] = 0.9;
    const got = readNotes({ note, onset, times: note.map((_, f) => (f * 256) / 22050) });
    assert.equal(got.length, 1);
    assert.equal(got[0].pitch, 60);
    assert.ok(Math.abs(got[0].start - (10 * 256) / 22050) < 0.03 && got[0].end > got[0].start + 0.25);
  });

  it("keeps one note at a time for a voice", () => {
    const one = oneVoice([{ start: 0, end: 1, pitch: 60, velocity: 100 }, { start: 0.5, end: 1.5, pitch: 64, velocity: 100 }]);
    for (let i = 1; i < one.length; i++) assert.ok(one[i].start >= one[i - 1].end - 1e-6);
  });

  it("splits a held low note where it is struck again", () => {
    const x = new Float32Array(RATE * 2);
    for (const at of [0, 1]) add(x, at, 1, (t) => 0.8 * Math.exp(-t * 4) * Math.sin(2 * Math.PI * 55 * t));
    const got = restrike([{ start: 0, end: 1.9, pitch: 33, velocity: 100 }], x, RATE);
    assert.equal(got.length, 2);
    assert.ok(Math.abs(got[1].start - 1) < 0.06, `${got[1].start}`);
  });

  it("calls the part whose words come back the hook", () => {
    const a = (k) => { const v = new Float32Array(24); v[k] = 1; v[(k + 7) % 24] = 0.5; return v; };
    // 4 bars of intro without voice, 8 of hook, 8 of verse, the same hook, 4 of outro.
    const prints = [...new Array(4).fill(null), ...[0, 1, 2, 3, 4, 5, 6, 7].map(a), ...[8, 9, 10, 11, 12, 13, 14, 15].map(a), ...[0, 1, 2, 3, 4, 5, 6, 7].map(a), ...new Array(4).fill(null)];
    const on = (from, to) => prints.map((_, i) => (i >= from && i < to ? -18 : -90));
    const s = findSections({ prints, vocals: on(4, 28), drums: on(4, 28), bass: on(4, 28), other: on(0, 32) });
    assert.deepEqual(s.map((x) => [x.name, x.start, x.length]), [["Intro", 0, 4], ["Hook 1", 4, 8], ["Verse 1", 12, 8], ["Hook 2", 20, 8], ["Outro", 28, 4]].map((x) => (x[0] === "Verse 1" ? [s[2].name, 12, 8] : x)));
    assert.match(s[2].name, /^Verse/);
    assert.deepEqual(playing([-18, -90, -18]), [true, false, true]);
  });
});

describe("studio anatomy: with the note model", () => {
  it("writes down the chords, key and bass of a song it hasn't heard", { timeout: 120_000 }, async (t) => {
    let model;
    try {
      const { noteModel } = await import(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../engines/concord-stems/describe.mjs"));
      model = await noteModel(2);
    } catch { model = null; }
    if (!model) { t.skip("onnxruntime-node is not installed here"); return; }
    const a = await takeApart(band({ bars: 12 }), RATE, model);
    assert.equal(`${a.key.name} ${a.key.scale}`, "A minor");
    assert.deepEqual(a.chords.slice(0, 4).map((c) => [c.root, /^m(?!aj)/.test(c.kind)]), [[9, true], [5, false], [0, false], [7, false]]);
    const held = (list) => list.reduce((t, n) => t + n.end - n.start, 0);
    const roots = a.notes.bass.filter((n) => [0, 5, 7, 9].includes(n.pitch % 12));
    assert.ok(held(roots) / held(a.notes.bass) > 0.95, `bass on the roots for ${held(roots)} of ${held(a.notes.bass)} seconds`);
    assert.ok(a.loops.some((l) => l.part === "drums"));
    assert.equal(a.loopBars, 4);
  });
});
