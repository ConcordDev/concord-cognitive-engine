// server/tests/studio-compose.test.js
//
// studio.compose deterministic song generation and project persistence.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerStudioActions from "../domains/studio.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`studio.${name}`);
  if (!fn) throw new Error(`studio.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerStudioActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled"); };
});

const ctxA = { actor: { userId: "u_compose" }, userId: "u_compose" };

function scaleSemitones(scale) {
  return scale === "minor" ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
}

function isInScale(pitch, rootSemi, scale) {
  const semi = pitch % 12;
  const intervals = scaleSemitones(scale);
  return intervals.includes((semi - rootSemi + 12) % 12);
}

function rootSemitone(key) {
  const table = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
  return table[key] ?? 0;
}

describe("studio.compose", () => {
  it("creates a deterministic song for the same seed", () => {
    const a = call("compose", ctxA, { title: "Seed Test", genre: "lofi", seed: 42, bars: 4 });
    const b = call("compose", ctxA, { title: "Seed Test", genre: "lofi", seed: 42, bars: 4 });
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(b.ok, true);
    assert.equal(JSON.stringify(a.result.song.tracks), JSON.stringify(b.result.song.tracks));
    assert.equal(a.result.project.id, a.result.project.id);
    assert.notEqual(a.result.project.id, b.result.project.id); // projects are different
  });

  it("differs for different seeds", () => {
    const a = call("compose", ctxA, { title: "Seed A", genre: "lofi", seed: 1, bars: 4 });
    const b = call("compose", ctxA, { title: "Seed B", genre: "lofi", seed: 2, bars: 4 });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.notEqual(
      JSON.stringify(a.result.song.tracks.find(t => t.role === "melody")?.notes),
      JSON.stringify(b.result.song.tracks.find(t => t.role === "melody")?.notes),
    );
  });

  it("persists a project with daw tracks/clips/notes", () => {
    const r = call("compose", ctxA, { title: "Persist", genre: "pop", bars: 4 });
    assert.equal(r.ok, true);
    const projectId = r.result.project.id;
    const stored = call("project-get", ctxA, { id: projectId });
    assert.equal(stored.ok, true);
    const daw = stored.result.project.daw;
    assert.ok(daw, "daw snapshot stored");
    assert.deepEqual(daw.tracks.map((t) => t.name), ["Chords", "Bass", "Melody", "Drums"]);
    for (const track of daw.tracks) {
      assert.ok(Array.isArray(track.clips) && track.clips.length > 0, `${track.name} has clips`);
      assert.ok(Array.isArray(track.clips[0].midiNotes) && track.clips[0].midiNotes.length > 0, `${track.name} has notes`);
      assert.ok(track.instrumentId, `${track.name} has instrument`);
    }
    assert.ok(daw.synthPresets && daw.synthPresets["pad-warm"], "pad preset stored");
    assert.ok(daw.synthPresets["sub-bass"], "bass preset stored");
    assert.ok(daw.synthPresets["saw-lead"], "lead preset stored");
  });

  it("clamps bpm and bars", () => {
    const r = call("compose", ctxA, { title: "Clamp", genre: "lofi", bpm: 500, bars: 32 });
    assert.equal(r.ok, true);
    assert.equal(r.result.song.bpm, 180);
    assert.equal(r.result.song.bars, 16);
  });

  it("computes durationSec correctly", () => {
    const r = call("compose", ctxA, { title: "Dur", genre: "lofi", bpm: 60, bars: 4 });
    assert.equal(r.ok, true);
    assert.equal(r.result.song.durationSec, 16);
  });

  it("keeps notes within MIDI range and inside the scale", () => {
    const r = call("compose", ctxA, { title: "Range", genre: "jazz", key: "F#", scale: "major", bars: 8 });
    assert.equal(r.ok, true);
    const rootSemi = rootSemitone("F#");
    for (const track of r.result.song.tracks) {
      for (const note of track.notes) {
        assert.ok(note.pitch >= 0 && note.pitch <= 127, `pitch ${note.pitch} in MIDI range`);
        // A drum note's pitch names a drum, and a bass line may walk between chords.
        if (track.role !== "bass" && track.role !== "drums") {
          assert.ok(isInScale(note.pitch, rootSemi, "major"), `pitch ${note.pitch} in F# major`);
        }
      }
    }
  });

  it("returns a project summary with id/name/bpm/key", () => {
    const r = call("compose", ctxA, { title: "Summary", genre: "edm", key: "C", scale: "minor", bpm: 128, bars: 8 });
    assert.equal(r.ok, true);
    assert.ok(r.result.project.id);
    assert.equal(r.result.project.name, "Summary");
    assert.equal(r.result.project.bpm, 128);
    assert.equal(r.result.project.key, "C");
  });

  it("uses per-genre defaults when inputs omitted", () => {
    const r = call("compose", ctxA, { title: "Defaults" });
    assert.equal(r.ok, true);
    assert.equal(r.result.song.genre, "lofi");
    assert.equal(r.result.song.bpm, 85);
    assert.equal(r.result.song.key, "C");
    assert.equal(r.result.song.scale, "major");
    assert.equal(r.result.song.bars, 8);
  });

  it("rejects unknown key or scale", () => {
    assert.equal(call("compose", ctxA, { title: "Bad Key", key: "H#" }).ok, false);
    assert.equal(call("compose", ctxA, { title: "Bad Scale", scale: "dorian" }).ok, false);
  });

  it("melody resolves to the tonic on the last bar", () => {
    const r = call("compose", ctxA, { title: "Resolve", genre: "lofi", key: "C", scale: "major", bars: 4, seed: 123 });
    assert.equal(r.ok, true);
    const melody = r.result.song.tracks.find(t => t.role === "melody")?.notes || [];
    const lastNote = melody[melody.length - 1];
    assert.ok(lastNote, "melody has notes");
    assert.equal(lastNote.pitch % 12, rootSemitone("C"), "last note is tonic C");
  });
});

describe("studio.compose key parsing (INC-127 review)", () => {
  for (const [input, key, scale] of [["Am", "A", "minor"], ["E minor", "E", "minor"], ["c#", "C#", "major"], ["F# major", "F#", "major"], ["Eb", "Eb", "major"], ["B♭m", "Bb", "minor"]]) {
    it(`accepts key "${input}"`, () => {
      const r = call("compose", ctxA, { genre: "lofi", key: input, scale: "major", seed: 1, bars: 4 });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.result.song.key, key);
      assert.equal(r.result.song.scale, scale);
    });
  }
  it("rejects nonsense keys with a helpful error", () => {
    const r = call("compose", ctxA, { genre: "lofi", key: "H minor" });
    assert.equal(r.ok, false);
    assert.match(r.error, /key not recognized/);
  });
  it("persists the DAW snapshot so Studio can reopen it via project-get", () => {
    const r = call("compose", ctxA, { title: "Reopen Me", genre: "lofi", seed: 3 });
    const g = call("project-get", ctxA, { id: r.result.project.id });
    assert.equal(g.ok, true, JSON.stringify(g));
    const daw = g.result.project.daw;
    assert.ok(daw && Array.isArray(daw.tracks) && daw.tracks.length >= 3);
    assert.ok(daw.tracks.some((t) => t.clips?.some((c) => (c.midiNotes || []).length > 0)));
  });
});

describe("studio.compose element-level inputs (generation audit item 1)", () => {
  it("accepts explicit drum step arrays, per lane", () => {
    const r = call("compose", ctxA, { title: "Drums", genre: "lofi", seed: 42, bars: 4, drums: { kick: [0, 4, 8, 12] } });
    assert.equal(r.ok, true, JSON.stringify(r));
    const lanes = Object.fromEntries(r.result.song.drums.lanes.map((l) => [l.pad, l.hits]));
    assert.deepEqual(lanes.kick, [0, 4, 8, 12], "explicit kick steps win");
    assert.deepEqual(lanes.snare, [4, 12], "omitted snare keeps the lofi default");
    assert.deepEqual(lanes.hat, [2, 6, 10, 14], "omitted hat keeps the lofi default");
  });

  it("kit selects a named drum pattern independent of genre", () => {
    const r = call("compose", ctxA, { title: "Kit", genre: "lofi", seed: 42, bars: 4, kit: "edm" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const lanes = Object.fromEntries(r.result.song.drums.lanes.map((l) => [l.pad, l.hits]));
    assert.deepEqual(lanes.kick, [0, 4, 8, 12], "edm kit kick pattern");
    assert.equal(r.result.song.kit, "edm");
    const over = call("compose", ctxA, { title: "KitOver", genre: "lofi", seed: 42, bars: 4, kit: "edm", drums: { kick: [0] } });
    const overLanes = Object.fromEntries(over.result.song.drums.lanes.map((l) => [l.pad, l.hits]));
    assert.deepEqual(overLanes.kick, [0], "explicit steps override the kit");
  });

  it("presets select the synth preset per role", () => {
    const r = call("compose", ctxA, { title: "Presets", genre: "lofi", seed: 42, bars: 4, presets: { melody: "pad-warm", chords: "saw-lead" } });
    assert.equal(r.ok, true, JSON.stringify(r));
    const byRole = Object.fromEntries(r.result.song.tracks.map((t) => [t.role, t.preset]));
    assert.equal(byRole.melody, "pad-warm");
    assert.equal(byRole.chords, "saw-lead");
    assert.equal(byRole.bass, "sub-bass", "omitted role keeps its default preset");
    const g = call("project-get", ctxA, { id: r.result.project.id });
    const dawMelody = g.result.project.daw.tracks.find((t) => t.name === "Melody");
    assert.equal(dawMelody.instrumentId, "pad-warm", "DAW track follows the chosen preset");
    const bad = call("compose", ctxA, { title: "BadPreset", genre: "lofi", seed: 42, bars: 4, presets: { melody: "no-such-preset" } });
    assert.equal(bad.result.song.tracks.find((t) => t.role === "melody").preset, "saw-lead", "unknown preset falls back to the role default");
  });

  it("melodyOctave moves the melody", () => {
    const low = call("compose", ctxA, { title: "Oct3", genre: "lofi", key: "C", scale: "major", seed: 42, bars: 4, melodyOctave: 3 });
    assert.equal(low.ok, true, JSON.stringify(low));
    const notes = low.result.song.tracks.find((t) => t.role === "melody").notes;
    assert.ok(Math.max(...notes.map((n) => n.pitch)) <= 59, "melody octave 3 stays at or below MIDI 59");
    assert.equal(low.result.song.melodyOctave, 3);
    const def = call("compose", ctxA, { title: "OctDef", genre: "lofi", key: "C", scale: "major", seed: 42, bars: 4, drums: { kick: [0, 8] } });
    const defNotes = def.result.song.tracks.find((t) => t.role === "melody").notes;
    // The last beat (and a possible half-beat repeat of it) resolves to the
    // tonic at MIDI 60; every other note sits in octave 5, MIDI 72-83.
    assert.ok(defNotes.every((n) => n.pitch === 60 || (n.pitch >= 72 && n.pitch <= 83)), "default melody octave 5: notes at MIDI 72-83, resolving to tonic 60");
    assert.equal(def.result.song.melodyOctave, 5);
    assert.equal(notes[notes.length - 1].pitch % 12, 0, "last note still resolves to the tonic pitch class");
  });

  it("melodyRange spans octaves", () => {
    const r = call("compose", ctxA, { title: "Range", genre: "lofi", key: "C", scale: "major", seed: 7, bars: 8, melodyRange: [4, 6] });
    assert.equal(r.ok, true, JSON.stringify(r));
    const pitches = r.result.song.tracks.find((t) => t.role === "melody").notes.map((n) => n.pitch);
    assert.ok(Math.min(...pitches) >= 48, "lowest melody pitch at or above the range low octave");
    assert.ok(Math.max(...pitches) <= 95, "highest melody pitch at or below the range high octave");
    assert.ok(Math.max(...pitches) - Math.min(...pitches) > 12, "melody spans more than one octave");
    assert.deepEqual(r.result.song.melodyRange, [4, 6]);
  });

  it("mixer eq/compressor/levels land in the persisted DAW snapshot", () => {
    const r = call("compose", ctxA, {
      title: "Mixer", genre: "lofi", seed: 42, bars: 4,
      mixer: { eq: { lowGain: 3, midGain: -2 }, compressor: { threshold: -20, ratio: 4 }, levels: { master: -3, melody: 2 } },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const g = call("project-get", ctxA, { id: r.result.project.id });
    const bus = g.result.project.daw.masterBus;
    const eq = bus.inserts.find((i) => i.id === "master-eq");
    assert.deepEqual(eq.params, { lowGain: 3, midGain: -2, highGain: 0 });
    const comp = bus.inserts.find((i) => i.id === "master-comp");
    assert.deepEqual(comp.params, { threshold: -20, ratio: 4, attack: 0.01, release: 0.1 });
    assert.equal(bus.volume, -3, "master level");
    const dawMelody = g.result.project.daw.tracks.find((t) => t.name === "Melody");
    assert.equal(dawMelody.volume, 2, "melody level");
    const dawChords = g.result.project.daw.tracks.find((t) => t.name === "Chords");
    assert.equal(dawChords.volume, 0, "omitted level stays 0");
    assert.deepEqual(r.result.song.mixer.eq, { lowGain: 3, midGain: -2, highGain: 0 });
  });

  it("mixer saturation adds a Master Saturation insert only when drive > 0", () => {
    const r = call("compose", ctxA, { title: "Sat", genre: "lofi", seed: 42, bars: 4, mixer: { saturation: 0.5 } });
    assert.equal(r.ok, true, JSON.stringify(r));
    const g = call("project-get", ctxA, { id: r.result.project.id });
    const sat = g.result.project.daw.masterBus.inserts.find((i) => i.id === "master-sat");
    assert.ok(sat, "saturation insert present");
    assert.equal(sat.type, "overdrive");
    assert.equal(sat.params.drive, 0.5);
    const plain = call("compose", ctxA, { title: "NoSat", genre: "lofi", seed: 42, bars: 4 });
    const g2 = call("project-get", ctxA, { id: plain.result.project.id });
    assert.equal(g2.result.project.daw.masterBus.inserts.some((i) => i.id === "master-sat"), false, "no saturation insert without a drive");
  });

  it("prompt names the song and is stored", () => {
    const a = call("compose", ctxA, { genre: "lofi", seed: 42, bars: 4, prompt: "dark lofi for studying" });
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(a.result.song.title, "dark lofi for studying");
    assert.equal(a.result.song.prompt, "dark lofi for studying");
    const b = call("compose", ctxA, { genre: "lofi", seed: 42, bars: 4, prompt: "dark lofi for studying" });
    assert.equal(JSON.stringify(a.result.song.tracks), JSON.stringify(b.result.song.tracks), "same prompt + seed is deterministic");
  });

  it("adds no mix changes nobody asked for", () => {
    const r = call("compose", ctxA, { title: "Plain", genre: "lofi", seed: 42, bars: 4 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.song.prompt, null);
    assert.deepEqual(r.result.song.mixer.eq, { lowGain: 0, midGain: 0, highGain: 0 });
    assert.deepEqual(r.result.song.mixer.compressor, { threshold: -12, ratio: 2, attack: 0.01, release: 0.1 });
    assert.equal(r.result.song.mixer.levels.master, 0);
    const g = call("project-get", ctxA, { id: r.result.project.id });
    assert.equal(g.result.project.daw.masterBus.inserts.some((i) => i.id === "master-sat"), false);
  });
});

describe("studio.compose from someone's own words", () => {
  const ask = (request, more = {}) => {
    const r = call("compose", ctxA, { request, ...more });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r.result.song;
  };
  const on = (song, role) => song.tracks.find((t) => t.role === role);

  it("plays recorded instruments, not three synths", () => {
    for (const genre of ["lofi", "trap", "jazz", "rock", "pop", "house"]) {
      const song = ask(`make me a ${genre} beat`);
      assert.equal(song.drums, undefined);
      for (const role of ["chords", "melody"]) assert.match(on(song, role).preset, /^rec:/, `${genre} ${role}`);
      assert.match(on(song, "drums").preset, /^drums:kit-/);
    }
  });

  it("the person's words win over the model's guesses", () => {
    const song = ask("a dark trap beat at 140 bpm in A minor with a sad piano melody", { genre: "lofi", key: "C", scale: "major", bpm: 85, bars: 4 });
    assert.deepEqual([song.genre, song.bpm, song.key, song.scale], ["trap", 140, "A", "minor"]);
    assert.match(on(song, "melody").preset, /piano/);
    assert.ok(song.durationSec > 30, "a song, not four bars");
  });

  it("changes the last song and keeps the rest of it", () => {
    const first = ask("happy pop song in G");
    const second = ask("now make it slower and take the drums out");
    assert.equal(second.changedFrom, first.title);
    assert.ok(second.bpm < first.bpm);
    assert.equal(on(second, "drums"), undefined);
    assert.deepEqual([second.key, second.scale, second.genre], [first.key, first.scale, first.genre]);
    assert.deepEqual(on(second, "melody").notes.map((n) => n.pitch), on(first, "melody").notes.map((n) => n.pitch));
    assert.equal(ask("add the drums back").tracks.length, 4);
  });

  it("the same words twice make two songs, and a new song isn't a change", () => {
    const a = ask("make a jazz tune"), b = ask("make a jazz tune");
    assert.notEqual(a.seed, b.seed);
    assert.equal(ask("make me a darker beat").changedFrom, undefined);
    globalThis._concordSTATE = { dtus: new Map() };
    assert.equal(ask("make it darker").changedFrom, undefined, "nothing to change yet");
  });

  it("keeps the chords and bass when the scale isn't the style's own", () => {
    const r = call("compose", ctxA, { genre: "lofi", key: "C", scale: "minor", bars: 4, sections: [{ name: "A", bars: 4 }] });
    for (const t of r.result.song.tracks) assert.ok(t.notes.length > 0, `${t.role} plays`);
  });
});
