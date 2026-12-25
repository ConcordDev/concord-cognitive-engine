// One piece of music a day of Concord's own (emergent/music-cycle.js), and
// playing a Studio song into a WAV on the server (lib/studio-render.js).
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import registerStudioActions from "../domains/studio.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concord-music-"));
process.env.ARTIFACT_DIR = process.env.DATA_DIR = dir;
const missing = (what) => () => assert.fail(`no ${what}`);
const { renderSong, RECORDED = {} } = await import("../lib/studio-render.js").catch(() => ({ renderSong: missing("server renderer") }));
const { runMusic } = await import("../emergent/music-cycle.js").catch(() => ({ runMusic: missing("music job") }));

const actions = new Map();
registerStudioActions((d, n, h) => actions.set(n, h));
const compose = (params) => actions.get("compose")({ actor: { userId: "u1" } }, null, params);
let db, STATE;
after(() => { delete globalThis._concordSTATE; fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(async () => {
  process.env.CONCORD_AI_INTENSITY = "low";
  db = new Database(":memory:");
  await runMigrations(db);
  STATE = globalThis._concordSTATE = { db, dtus: new Map() };
  db.prepare("INSERT INTO dtu_store (id, title, tier, scope, visibility, created_at, updated_at, data) VALUES ('d_public', 'How tides shape a harbor', 'regular', 'global', 'public', 'now', 'now', ?)")
    .run(JSON.stringify({ human: { summary: "Twice a day the harbor empties and fills, and the boats rest on the mud between." } }));
});

const IDEA = {
  subject: 1, title: "Low Water", genre: "jazz", key: "Eb", mode: "major", tempo: 96, form: ["A", "B", "A"], chords: "felt-piano", lead: "clarinet", bass: "upright-bass", drums: "kit-jazz",
  idea: "A clarinet leans over slow soft chords the way boats lean on mud at dawn, then the drums arrive like water coming back, unhurried and a little bright.",
};
const OTHER = {
  ...IDEA, title: "Paper Planets", genre: "ambient", key: "D", tempo: 72, chords: "vibraphone", lead: "kalimba", drums: "none",
  idea: "Small bright plucks circle each other without ever landing, over long glowing bars that swell and fade, weightless and curious, like folded planets hanging in glass.",
};
const make = (idea = IDEA, opts = {}) => runMusic({ db, STATE, action: (n) => actions.get(n), think: async () => ({ finalText: JSON.stringify(idea), modelUsed: "test-model" }), ...opts });
const kept = () => ({ projects: [...(STATE.studioLens?.projects.get("concord-resident")?.values() || [])], media: db.prepare("SELECT * FROM media_index").all(), art: db.prepare("SELECT * FROM creative_artifacts").all() });

function readWav(b) {
  assert.deepEqual([b.toString("latin1", 0, 4), b.toString("latin1", 8, 16), b.toString("latin1", 36, 40)], ["RIFF", "WAVEfmt ", "data"]);
  assert.deepEqual([b.readUInt32LE(4), b.readUInt16LE(20), b.readUInt16LE(22), b.readUInt32LE(24), b.readUInt16LE(34), b.readUInt32LE(40)], [b.length - 8, 1, 2, 44100, 16, b.length - 44]);
  const L = new Float32Array((b.length - 44) / 4);
  for (let i = 0; i < L.length; i++) L[i] = b.readInt16LE(44 + i * 4) / 32768;
  return L;
}
/** The pitch in Hz, from how well the sound lines up with itself a moment later. */
function pitchOf(x) {
  const a = x.subarray(22050, 22050 + 8192), score = [];
  for (let lag = 60; lag < 1200; lag++) { let s = 0; for (let i = 0; i + lag < a.length; i++) s += a[i] * a[i + lag]; score[lag] = s / (a.length - lag); }
  const top = Math.max(...score.slice(60));
  let lag = 61; while (!(score[lag] > 0.9 * top && score[lag] >= score[lag - 1] && score[lag] >= score[lag + 1])) lag++;
  return 44100 / lag;
}
const oneNote = (instrumentId, pitch, more = {}) => ({ bpm: 60, tracks: [{ name: "T", type: "midi", instrumentId, clips: [{ type: "midi", startBeat: 0, midiNotes: [{ pitch, velocity: 100, startBeat: 0, lengthBeats: 2 }] }], ...more }] });

test("Concord saves one project and one song that really plays", async () => {
  const r = await make();
  assert.equal(r.status, "done", JSON.stringify(r));
  const { projects, media, art } = kept();
  assert.deepEqual([projects.length, media.length, art.length], [1, 1, 1]);
  assert.deepEqual([projects[0].id, media[0].id, art[0].dtu_id], [r.projectId, r.mediaId, r.mediaId]);
  assert.deepEqual([art[0].type, art[0].marketplace_status, art[0].price, media[0].privacy, media[0].mime_type], ["music_track", "draft", null, "public", "audio/wav"]);

  const { daw } = projects[0], p = JSON.parse(media[0].row_json).provenance;
  assert.deepEqual(daw.tracks.map((t) => t.instrumentId), ["rec:felt-piano", "rec:upright-bass", "rec:clarinet", "drums:kit-jazz"]);
  assert.deepEqual([p.projectId, p.ideaModel, p.startedFrom.id, daw.provenance.idea], [r.projectId, "test-model", "d_public", IDEA.idea]);

  const wav = readWav(fs.readFileSync(media[0].disk_path)), sec = wav.length / 44100, peak = wav.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(sec > 60 && sec < 120, `${sec} s`);
  assert.ok(peak > 0.3 && peak < 1, `peak ${peak}`);
  for (let s = 0; s < 70; s += 10) assert.ok(wav.subarray(s * 44100, (s + 10) * 44100).some((v) => Math.abs(v) > 0.02), `silent from ${s} s`);

  // A comes back: the third section is the first one's tune again.
  const tune = daw.tracks[2].clips[0].midiNotes, at = (from) => tune.filter((n) => n.startBeat >= from && n.startBeat < from + 32).map((n) => [n.pitch, n.startBeat - from]);
  assert.deepEqual(at(16), at(80));
  assert.notDeepEqual(at(16), at(48));
});

test("the same idea again is refused, and so is the same tune under another idea", async () => {
  const fixed = () => { let x = 5; return () => (x = (x * 48271) % 2147483647) / 2147483647; };
  await make(IDEA, { rand: fixed() });
  assert.deepEqual(await make(IDEA, { triggered: true }).then((r) => [r.status, r.reason]), ["not_kept", "idea_not_new"]);
  assert.equal((await make({ ...OTHER, genre: "jazz", mode: "major" }, { triggered: true, rand: fixed() })).reason, "sounds_like_an_earlier_one");
  assert.deepEqual([kept().projects.length, kept().media.length], [1, 1]);
  assert.equal((await make(OTHER, { triggered: true })).status, "done");
  assert.equal(kept().media.length, 2);
});

test("an answer outside the lists, or a song that can't be played, saves nothing", async () => {
  assert.equal((await make({ ...IDEA, lead: "theremin" }, { triggered: true })).reason, "unusable_idea");
  const muted = (n) => (ctx, a, p) => { const r = actions.get(n)(ctx, a, p); r.result.daw?.tracks.forEach((t) => { t.mute = true; }); return r; };
  assert.equal((await make(IDEA, { triggered: true, action: muted })).reason, "no_notes");
  assert.deepEqual(kept(), { projects: [], media: [], art: [] });
});

test("once a day by itself, nothing at idle without a trigger, never at off", async () => {
  await make();
  assert.equal((await make(OTHER)).skipped, "daily_cap");
  db.exec("DELETE FROM autonomy_runs");
  const think = missing("asking the brain");
  process.env.CONCORD_AI_INTENSITY = "idle";
  assert.equal((await make(OTHER, { think })).skipped, "idle");
  process.env.CONCORD_AI_INTENSITY = "off";
  assert.equal((await make(OTHER, { think, triggered: true })).skipped, "off");
});

test("recorded instruments and synth presets play the note that is written", async () => {
  const synthPresets = compose({ save: false }).result.daw.synthPresets;
  for (const [id, pitch] of [["rec:grand-piano", 69], ["rec:clarinet", 65], ["rec:cellos", 51], ["rec:upright-bass", 43], ["saw-lead", 69], ["sub-bass", 45]]) {
    const r = await renderSong({ ...oneNote(id, pitch), synthPresets });
    assert.ok(r.ok, `${id}: ${r.reason}`);
    const want = 440 * 2 ** ((pitch - 69) / 12), cents = Math.abs(1200 * Math.log2(pitchOf(readWav(r.wav)) / want));
    assert.ok(cents < 35, `${id} is ${cents.toFixed(0)} cents off`);
  }
});

test("every instrument has its recording, and a track it can't play is named", async () => {
  assert.ok(Object.keys(RECORDED).length > 15);
  for (const id of Object.keys(RECORDED)) assert.ok((await renderSong(oneNote(id, 60))).ok, id);
  const song = oneNote("rec:grand-piano", 60);
  song.tracks.push({ ...oneNote("someone-elses-synth", 60).tracks[0], name: "Other" });
  assert.deepEqual(await renderSong(song).then((r) => [r.played, r.skipped]), [["T"], ["Other"]]);
  assert.equal((await renderSong({ tracks: [] })).reason, "no_notes");
});

test("compose in sections: checked sounds, and nothing saved when asked not to", () => {
  const r = compose({ genre: "lofi", save: false, sections: [{ bars: 4, seed: 1, parts: ["chords"] }, { bars: 8, seed: 2 }], sounds: { drums: "drums:kit-dusty" } });
  assert.equal(r.result.song.bars, 12);
  const [, , melody, drums] = r.result.song.tracks;
  assert.ok(melody.notes.length && melody.notes.every((n) => n.startBeat >= 16));
  assert.ok(drums.notes.length && drums.notes.every((n) => n.startBeat >= 16 && n.startBeat < 48));
  assert.equal(STATE.studioLens?.projects.size || 0, 0);
  assert.match(compose({ sections: [{}], sounds: { bass: "drums:kit-dusty" } }).error, /not in the library/);
  assert.equal(compose({ sections: [] }).ok, false);
  assert.ok(compose({ title: "Plain" }).result.project.id, "the plain call still saves");
});
