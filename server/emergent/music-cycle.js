// server/emergent/music-cycle.js
//
// Concord writes a piece of music of its own, one a day at most. The brain
// takes something people can already read on Concord and decides the idea:
// genre, key, tempo, mood, form and which recorded instruments play. The
// Studio's composer writes the notes, the server plays them into a WAV, and
// it is kept only if it is new and really sounds.
//
// When it may run: lib/autonomy/daily-job.js.

import { infer } from "../lib/inference/index.js";
import { renderSong } from "../lib/studio-render.js";
import { runDailyJob } from "../lib/autonomy/daily-job.js";
import { recordRun, lastRunAt, recentRuns } from "../lib/autonomy/runs.js";
import { RESIDENT, publicSources, parseJson, overlap, keepPiece } from "../lib/autonomy/creative.js";

const JOB = "music";
const SAME_IDEA = 0.7;    // share of words
const SAME_TUNE = 0.5;    // share of four-step melody shapes
const TRIES = 24;         // tunes written per section, best one kept

const GENRES = ["lofi", "pop", "rock", "edm", "hiphop", "jazz", "ambient"];
const CHORDS = ["grand-piano", "felt-piano", "upright-piano", "fm-piano", "chapel-organ", "vibraphone", "harp", "archtop", "jazz-guitar", "violas"];
const LEADS = ["grand-piano", "felt-piano", "vibraphone", "marimba", "kalimba", "harp", "jazz-guitar", "cellos", "solo-violin", "flute", "clarinet", "muted-trumpet", "tenor-sax"];
const BASSES = ["upright-bass", "finger-bass", "flat-bass"];
const KITS = ["kit-rock", "kit-tight", "kit-jazz", "kit-dusty", "kit-hands", "kit-cinematic", "none"];
// The composer's tunes sit around C5; these speak lower down.
const LOW_LEADS = new Set(["cellos", "tenor-sax", "jazz-guitar"]);

function prompt(sources, past) {
  return `You write original instrumental music for Concord. Choose one of these as your subject and decide what a short piece about it should sound like. Do not name or imitate any artist or existing song.

${sources.map((s, i) => `${i + 1}. ${s.title}: ${s.summary}`).join("\n")}
${past.length ? `\nAlready written, so do something different:\n${past.map((p) => `- ${p.title}: ${p.idea.slice(0, 140)}`).join("\n")}\n` : ""}
genre: ${GENRES.join(", ")}
chords: ${CHORDS.join(", ")}
lead: ${LEADS.join(", ")}
bass: ${BASSES.join(", ")}
drums: ${KITS.join(", ")}
form: 3 to 5 letters from A, B and C. The same letter is the same tune coming back.

Answer with JSON only: {"subject":<number>,"title":"<short title>","idea":"<the musical idea and its mood, and why it fits the subject, 25 to 80 words>","genre":"","key":"<like D or F#>","mode":"major or minor","tempo":<60 to 180>,"form":["A","B","A"],"chords":"","lead":"","bass":"","drums":""}`;
}

function readIdea(p, sources) {
  const source = sources[p?.subject - 1], title = String(p?.title || "").trim(), idea = String(p?.idea || "").trim();
  const form = Array.isArray(p?.form) ? p.form.map(String) : [];
  const ok = source && title.length >= 3 && title.length <= 80 && idea.length >= 60 && idea.length <= 800
    && GENRES.includes(p.genre) && ["major", "minor"].includes(p.mode) && /^[A-G][#b]?$/.test(p.key) && p.tempo >= 60 && p.tempo <= 180
    && form.length >= 3 && form.length <= 5 && form.every((x) => /^[ABC]$/.test(x)) && new Set(form).size > 1
    && CHORDS.includes(p.chords) && LEADS.includes(p.lead) && BASSES.includes(p.bass) && KITS.includes(p.drums);
  return ok ? { source, title, idea, genre: p.genre, key: p.key, mode: p.mode, tempo: Math.round(p.tempo), form, chords: p.chords, lead: p.lead, bass: p.bass, drums: p.drums } : null;
}

const steps = (notes) => notes.slice(1).map((n, i) => n.pitch - notes[i].pitch);

/** The melody's shape: every run of four moves, so the same tune in another key still matches. */
export function shapes(notes) {
  // Without octaves: the composer folds a tune back into range at a different place in each key.
  const s = steps(notes).map((d) => ((d % 12) + 12) % 12);
  return [...new Set(s.slice(3).map((_, i) => s.slice(i, i + 4).join(",")))];
}
export function sameTune(a, b) {
  const x = new Set(a), y = new Set(b), both = [...x].filter((v) => y.has(v)).length;
  return x.size && y.size ? both / Math.min(x.size, y.size) : 0;
}

/** How singable a tune is: small moves, few repeats, room to breathe, a clear high point. */
function singable(notes, beats) {
  const s = steps(notes);
  if (s.length < 6) return -Infinity;
  const jumps = s.reduce((t, d) => t + Math.max(0, Math.abs(d) - 4), 0) / s.length;
  const stuck = s.filter((d) => d === 0).length / s.length, top = Math.max(...notes.map((n) => n.pitch));
  return -jumps - 2 * stuck - 2 * Math.abs(notes.length / beats - 0.85) - 0.1 * notes.filter((n) => n.pitch === top).length;
}

function write(idea, compose, rand) {
  const lead = idea.lead, drums = idea.drums === "none" ? null : `drums:${idea.drums}`;
  const base = {
    title: idea.title, genre: idea.genre, key: idea.key, scale: idea.mode, bpm: idea.tempo, save: false, melodyOctave: LOW_LEADS.has(lead) ? 4 : 5,
    sounds: { chords: `rec:${idea.chords}`, bass: `rec:${idea.bass}`, melody: `rec:${lead}`, ...(drums ? { drums } : {}) },
    mixer: { levels: { chords: -7, bass: -4, melody: -3 }, compressor: { threshold: -14, ratio: 2, attack: 0.02, release: 0.2 } },
  };
  const make = (sections) => {
    const r = compose({ ...base, sections });
    if (!r?.ok) throw new Error(r?.error || "the composer failed");
    return r.result;
  };
  const tune = {}, taken = [];
  for (const letter of new Set(idea.form)) {
    let best = null;
    for (let i = 0; i < TRIES; i++) {
      const seed = 1 + Math.floor(rand() * 2_000_000_000), notes = make([{ bars: 8, seed }]).song.tracks[2].notes, sh = shapes(notes);
      const score = singable(notes, 32) - (taken.some((t) => sameTune(t, sh) > 0.3) ? 5 : 0);
      if (!best || score > best.score) best = { seed, score, sh };
    }
    tune[letter] = best.seed; taken.push(best.sh);
  }
  const first = tune[idea.form[0]], last = tune[idea.form.at(-1)];
  return make([
    { name: "Opening", bars: 4, seed: first, parts: ["chords"] },
    ...idea.form.map((letter, i) => ({ name: letter, bars: 8, seed: tune[letter], parts: i === 0 ? ["chords", "bass", "melody"] : ["chords", "bass", "melody", "drums"] })),
    { name: "Ending", bars: 4, seed: last, parts: ["chords", "bass"] },
  ]);
}

async function tryOnce({ db, STATE, think, action, rand }) {
  const record = (status, reason, more = {}) => recordRun(db, { job: JOB, actorId: RESIDENT, status, reason, ...more });
  const studio = (name, params) => action(name)({ actor: { userId: RESIDENT }, db }, null, params);
  try {
    const sources = publicSources(db);
    if (!sources.length) return record("nothing_done", "nothing_to_start_from");
    const past = recentRuns(db, JOB, 200).map((r) => r.detail);
    const said = await think(prompt(sources, past.slice(0, 12)));
    if (said?.error || !said?.finalText) return record("nothing_done", said?.error || "empty_answer");
    const idea = readIdea(parseJson(said.finalText), sources);
    if (!idea) return record("nothing_done", "unusable_idea");
    const { source, ...plan } = idea, detail = { ...plan, sourceId: source.id };
    if (past.some((p) => overlap(p.idea, idea.idea) >= SAME_IDEA)) return record("not_kept", "idea_not_new", { detail });

    const { song, daw } = write(idea, (p) => studio("compose", p), rand);
    const tune = shapes(song.tracks[2].notes);
    if (past.some((p) => p.tune && sameTune(p.tune, tune) >= SAME_TUNE)) return record("not_kept", "sounds_like_an_earlier_one", { detail });

    const audio = await renderSong(daw);
    if (!audio.ok) return record("not_kept", audio.reason, { detail });
    if (audio.skipped.length || audio.durationSec < 30) return record("not_kept", audio.skipped.length ? "a_part_could_not_play" : "too_short", { detail });

    const provenance = { madeBy: "Concord, by itself", idea: idea.idea, startedFrom: { id: source.id, title: source.title }, ideaModel: said.modelUsed || null, notesBy: "Studio composer", soundBy: "Studio recorded instruments" };
    const saved = studio("project-create", { name: idea.title, bpm: song.bpm, key: song.key, scale: song.scale, genre: song.genre, daw: { ...daw, provenance } });
    if (!saved?.ok) throw new Error(saved?.error || "the project was not saved");
    const projectId = saved.result.project.id;
    const kept = await keepPiece({
      db, STATE, type: "music_track", mediaType: "audio", title: idea.title,
      description: `Written and played by Concord, starting from “${source.title}”.`,
      buffer: audio.wav, mimeType: "audio/wav", filename: "song.wav", tags: ["concord-original", "ai-made", "music", idea.genre],
      genre: idea.genre, duration: Math.round(audio.durationSec), provenance: { ...provenance, projectId },
    });
    return { ...record("done", null, { outputId: kept.mediaId, detail: { ...detail, tune, projectId, ...kept } }), projectId, ...kept };
  } catch (err) {
    // Recorded too, so something that keeps breaking is tried once a day, not on every beat.
    return record("failed", String(err?.message || err).slice(0, 200));
  }
}

/** @param {{ db: object, triggered?: boolean }} opts  triggered: somebody asked for a run now. The rest are seams for tests. */
export async function runMusic({
  db, triggered = false, STATE = globalThis._concordSTATE, rand = Math.random,
  think = (intent) => infer({ role: "subconscious", intent, callerId: "emergent:concord:music", maxSteps: 1 }, db),
  action = (name) => globalThis.__concordLensActions.get(`studio.${name}`),
} = {}) {
  return runDailyJob({ name: JOB, triggered, lastTryAt: () => lastRunAt(db, JOB), work: () => tryOnce({ db, STATE, think, action, rand }) });
}
